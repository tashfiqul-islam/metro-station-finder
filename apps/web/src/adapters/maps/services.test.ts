import { DHAKA_AREA } from "@metro/core";
import { beforeEach, expect, test, vi } from "vitest";

import type { MakeBaseMap } from "./base-map";
import type { PlacesApi } from "./place-search";
import type { RouteApi } from "./routes";
import { loadMaps } from "./services";

class FakeToken {
  readonly kind = "token";
}

/** Fake libraries in the shape Google's satisfy: the adapter wraps them in its own services. */
const libraries = vi.hoisted(() => ({
  loadLibraries: vi.fn<typeof load>(),
}));
vi.mock("./libraries", () => libraries);

/** The loader's shape: the map library first, the other two after it. */
const load = (_apiKey: string) =>
  Promise.resolve({ maps: fakeLibraries.maps, rest: Promise.resolve(fakeLibraries) });

const fakeLibraries = {
  places: {
    AutocompleteSessionToken: FakeToken,
    AutocompleteSuggestion: {
      fetchAutocompleteSuggestions: vi.fn<
        PlacesApi["AutocompleteSuggestion"]["fetchAutocompleteSuggestions"]
      >(() => Promise.resolve({ suggestions: [] })),
    },
  },
  routes: {
    Route: {
      computeRoutes: vi.fn<RouteApi["computeRoutes"]>(() =>
        Promise.resolve({
          routes: [
            {
              distanceMeters: 1234,
              durationMillis: 900_000,
              path: [
                { lat: 12.34, lng: 56.78 },
                { lat: 12.35, lng: 56.79 },
              ],
            },
          ],
        }),
      ),
    },
  },
  maps: {
    Map: vi.fn<(element: HTMLElement, options: unknown) => never>(() => {
      throw new Error("secret key=abc");
    }),
    OverlayView: vi.fn<() => object>(),
  },
};

/** The area the caller passes (planning#336); the adapter refuses any other (planning#358). */
const AREA = DHAKA_AREA;

/** A fictional line the caller passes (planning#265). */
const line = [
  { lat: 12.34, lng: 56.78 },
  { lat: 12.4, lng: 56.8 },
];

beforeEach(() => {
  libraries.loadLibraries.mockReset().mockImplementation(load);
});

test("METRO-177 loadMaps loads the libraries with the key and wraps them in the adapter's services", async () => {
  const { places, routes } = await loadMaps(
    "fake-key-for-tests",
    vi.fn<(makeMap: MakeBaseMap) => void>(),
  );
  expect(libraries.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests");
  await expect(places.suggest("Fictional Lane", AREA)).resolves.toEqual([]);
  expect(
    fakeLibraries.places.AutocompleteSuggestion.fetchAutocompleteSuggestions,
  ).toHaveBeenCalledWith(expect.objectContaining({ input: "Fictional Lane" }));
  await expect(
    // Synthetic ends inside the Dhaka area: the adapter asks Google for no route outside it (planning#358).
    routes.walk({ lat: 23.8, lng: 90.4 }, { lat: 23.7, lng: 90.41 }),
  ).resolves.toEqual({
    distance: 1234,
    durationSeconds: 900,
    path: [
      { lat: 12.34, lng: 56.78 },
      { lat: 12.35, lng: 56.79 },
    ],
  });
});

test("planning#197 loadMaps binds the maps library to the base map maker", async () => {
  const offerMap = vi.fn<(makeMap: MakeBaseMap) => void>();
  await loadMaps("fake-key-for-tests", offerMap);
  const makeMap = offerMap.mock.calls[0]?.[0];
  const element = document.createElement("div");
  // This fake's Map constructor throws, so no map is made; the library reached it with the element.
  expect(
    makeMap?.(element, "light", vi.fn<() => void>(), () => "#000000", vi.fn<() => void>(), line),
  ).toBeNull();
  expect(fakeLibraries.maps.Map).toHaveBeenCalledWith(
    element,
    expect.objectContaining({ colorScheme: "LIGHT" }),
  );
});
