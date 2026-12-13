import { beforeEach, expect, test, vi } from "vitest";

import type { PlacesApi } from "./place-search";
import type { RouteApi } from "./routes";
import { loadMaps } from "./services";

class FakeToken {
  readonly kind = "token";
}

/** Fake libraries in the shape Google's satisfy: the adapter wraps them in its own services. */
const libraries = vi.hoisted(() => ({
  loadLibraries: vi.fn<(apiKey: string) => Promise<typeof fakeLibraries>>(),
}));
vi.mock("./libraries", () => libraries);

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
        Promise.resolve({ routes: [{ distanceMeters: 1234, durationMillis: 900_000 }] }),
      ),
    },
  },
};

beforeEach(() => {
  libraries.loadLibraries.mockReset().mockResolvedValue(fakeLibraries);
});

test("METRO-177 loadMaps loads the libraries with the key and wraps them in the adapter's services", async () => {
  const { places, routes } = await loadMaps("fake-key-for-tests");
  expect(libraries.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests");
  await expect(places.suggest("Fictional Lane")).resolves.toEqual([]);
  expect(
    fakeLibraries.places.AutocompleteSuggestion.fetchAutocompleteSuggestions,
  ).toHaveBeenCalledWith(expect.objectContaining({ input: "Fictional Lane" }));
  await expect(
    routes.walk({ lat: 12.34, lng: 56.78 }, { lat: 12.35, lng: 56.79 }),
  ).resolves.toEqual({
    distance: 1234,
    durationSeconds: 900,
  });
});
