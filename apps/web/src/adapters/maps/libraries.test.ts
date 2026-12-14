import { expect, test, vi } from "vitest";

import { MAPS_VERSION } from "./config";
import { createLoader, loadLibraries, resetLibraries } from "./libraries";

type SetOptions = (options: { key: string; v: string }) => void;

const loader = vi.hoisted(() => ({
  setOptions: vi.fn<SetOptions>(),
  importLibrary: vi.fn<(name: string) => Promise<string>>((name) =>
    Promise.resolve(`library:${name}`),
  ),
}));

vi.mock("@googlemaps/js-api-loader", () => loader);

const mapsLibrary = (): Promise<string> => Promise.resolve("maps-library");
const coreLibrary = (): Promise<string> => Promise.resolve("core-library");

test("planning#197 the loader sets the key and pinned version once and imports the four libraries", async () => {
  const setOptions = vi.fn<SetOptions>();
  const places = vi.fn<() => Promise<string>>(() => Promise.resolve("places-library"));
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const maps = vi.fn<() => Promise<string>>(mapsLibrary);
  const core = vi.fn<() => Promise<string>>(coreLibrary);
  const { load } = createLoader({ setOptions, places, routes, maps, core });
  const first = load("fake-key-for-tests");
  const second = load("another-key");
  expect(second).toBe(first);
  expect(await first).toEqual({
    places: "places-library",
    routes: "routes-library",
    maps: "maps-library",
    core: "core-library",
  });
  expect(setOptions).toHaveBeenCalledExactlyOnceWith({
    key: "fake-key-for-tests",
    v: MAPS_VERSION,
  });
  expect(places).toHaveBeenCalledTimes(1);
  expect(routes).toHaveBeenCalledTimes(1);
  expect(maps).toHaveBeenCalledTimes(1);
  expect(core).toHaveBeenCalledTimes(1);
});

test("METRO-88 a failed load is kept and not retried", async () => {
  const places = vi.fn<() => Promise<string>>(() =>
    Promise.reject(new Error("script blocked key=abc")),
  );
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const { load } = createLoader({
    setOptions: vi.fn<SetOptions>(),
    places,
    routes,
    maps: mapsLibrary,
    core: coreLibrary,
  });
  await expect(load("fake-key-for-tests")).rejects.toThrow("script blocked");
  await expect(load("fake-key-for-tests")).rejects.toThrow("script blocked");
  expect(places).toHaveBeenCalledTimes(1);
});

test("planning#197 the real loader is wired to js-api-loader v2 setOptions and importLibrary", async () => {
  const libraries = await loadLibraries("fake-key-for-tests");
  expect(libraries).toEqual({
    places: "library:places",
    routes: "library:routes",
    maps: "library:maps",
    core: "library:core",
  });
  expect(loader.setOptions).toHaveBeenCalledExactlyOnceWith({
    key: "fake-key-for-tests",
    v: MAPS_VERSION,
  });
  expect(loader.importLibrary.mock.calls).toEqual([["places"], ["routes"], ["maps"], ["core"]]);
});

test("METRO-114 reset forgets a failure so a later load tries again, with the options set once", async () => {
  const setOptions = vi.fn<SetOptions>();
  const places = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("offline key=abc"))
    .mockResolvedValue("places-library");
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const { load, reset } = createLoader({
    setOptions,
    places,
    routes,
    maps: mapsLibrary,
    core: coreLibrary,
  });
  await expect(load("fake-key-for-tests")).rejects.toThrow("offline");
  reset();
  expect(await load("fake-key-for-tests")).toEqual({
    places: "places-library",
    routes: "routes-library",
    maps: "maps-library",
    core: "core-library",
  });
  expect(places).toHaveBeenCalledTimes(2);
  expect(setOptions).toHaveBeenCalledTimes(1);
});

test("METRO-114 the real reset is exported for the provider", () => {
  expect(typeof resetLibraries).toBe("function");
});
