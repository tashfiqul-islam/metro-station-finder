import { beforeEach, expect, test, vi } from "vitest";

import { loadMaps, resetLibraries } from "./index";
import { loadOnRequest, resetOnRequest } from "./on-request";

class FakeToken {
  readonly kind = "token";
}

/** Fake libraries in the shape Google's satisfy: the adapter wraps them in its own services. */
const libraries = vi.hoisted(() => ({
  loadLibraries: vi.fn(),
  resetLibraries: vi.fn(),
}));
vi.mock("./libraries", () => libraries);

const fakeLibraries = {
  places: {
    AutocompleteSessionToken: FakeToken,
    AutocompleteSuggestion: {
      fetchAutocompleteSuggestions: vi.fn(() => Promise.resolve({ suggestions: [] })),
    },
  },
  routes: {
    Route: {
      computeRoutes: vi.fn(() =>
        Promise.resolve({ routes: [{ distanceMeters: 1234, durationMillis: 900_000 }] }),
      ),
    },
  },
};

beforeEach(() => {
  libraries.loadLibraries.mockReset().mockResolvedValue(fakeLibraries);
  libraries.resetLibraries.mockReset();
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
  expect(resetLibraries).toBe(libraries.resetLibraries);
});

test("METRO-177 the provider's loader fetches the adapter chunk on request, and forgets a failed load only after a reset", async () => {
  await loadOnRequest("fake-key-for-tests");
  expect(libraries.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests");
  expect(libraries.resetLibraries).not.toHaveBeenCalled();
  resetOnRequest();
  await loadOnRequest("fake-key-for-tests");
  expect(libraries.resetLibraries).toHaveBeenCalledTimes(1);
  // The reset is used once: the next load does not forget again.
  await loadOnRequest("fake-key-for-tests");
  expect(libraries.resetLibraries).toHaveBeenCalledTimes(1);
  expect(libraries.loadLibraries).toHaveBeenCalledTimes(3);
});
