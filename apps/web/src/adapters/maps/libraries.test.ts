import { expect, test, vi } from "vitest";

import { MAPS_VERSION } from "./config";
import { createLoader, loadLibraries, resetLibraries } from "./libraries";
import type { Loader } from "./libraries";

/** What a whole load gives, once every library is in. */
async function whole<P, R, M>(loading: ReturnType<Loader<P, R, M>["load"]>) {
  const { maps, rest } = await loading;
  return { maps, ...(await rest) };
}

type SetOptions = (options: { key: string; v: string; region: string }) => void;

const loader = vi.hoisted(() => ({
  setOptions: vi.fn<SetOptions>(),
  importLibrary: vi.fn<(name: string) => Promise<string>>((name) =>
    Promise.resolve(`library:${name}`),
  ),
}));

vi.mock("@googlemaps/js-api-loader", () => loader);

const mapsLibrary = (): Promise<string> => Promise.resolve("maps-library");

test("planning#197 planning#358 the loader sets the key, pinned version and Bangladesh region once and imports the three libraries", async () => {
  const setOptions = vi.fn<SetOptions>();
  const places = vi.fn<() => Promise<string>>(() => Promise.resolve("places-library"));
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const maps = vi.fn<() => Promise<string>>(mapsLibrary);
  const { load } = createLoader({ setOptions, places, routes, maps });
  const first = load("fake-key-for-tests");
  const second = load("another-key");
  expect(second).toBe(first);
  expect(await whole(first)).toEqual({
    places: "places-library",
    routes: "routes-library",
    maps: "maps-library",
  });
  expect(setOptions).toHaveBeenCalledExactlyOnceWith({
    key: "fake-key-for-tests",
    v: MAPS_VERSION,
    region: "BD",
  });
  expect(places).toHaveBeenCalledTimes(1);
  expect(routes).toHaveBeenCalledTimes(1);
  expect(maps).toHaveBeenCalledTimes(1);
});

test("the map library is given without waiting for search and routes, all asked for at once", async () => {
  const gate: { open?: (library: string) => void } = {};
  const places = vi.fn<() => Promise<string>>(
    () =>
      new Promise((resolve) => {
        gate.open = resolve;
      }),
  );
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const { load } = createLoader({
    setOptions: vi.fn<SetOptions>(),
    places,
    routes,
    maps: mapsLibrary,
  });
  const loading = load("fake-key-for-tests");
  expect(places).toHaveBeenCalledTimes(1);
  expect(routes).toHaveBeenCalledTimes(1);
  const { maps, rest } = await loading;
  expect(maps).toBe("maps-library");
  gate.open?.("places-library");
  expect(await rest).toEqual({ places: "places-library", routes: "routes-library" });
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
  });
  await expect(whole(load("fake-key-for-tests"))).rejects.toThrow("script blocked");
  await expect(whole(load("fake-key-for-tests"))).rejects.toThrow("script blocked");
  expect(places).toHaveBeenCalledTimes(1);
});

test("planning#197 the real loader is wired to js-api-loader v2 setOptions and importLibrary", async () => {
  const libraries = await whole(loadLibraries("fake-key-for-tests"));
  expect(libraries).toEqual({
    places: "library:places",
    routes: "library:routes",
    maps: "library:maps",
  });
  expect(loader.setOptions).toHaveBeenCalledExactlyOnceWith({
    key: "fake-key-for-tests",
    v: MAPS_VERSION,
    region: "BD",
  });
  expect(loader.importLibrary.mock.calls).toEqual([["maps"], ["places"], ["routes"]]);
});

test("METRO-114 reset forgets a failure so a later load tries again, with the options set once", async () => {
  const setOptions = vi.fn<SetOptions>();
  const places = vi
    .fn<() => Promise<string>>()
    .mockRejectedValueOnce(new Error("offline key=abc"))
    .mockResolvedValue("places-library");
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const { load, reset } = createLoader({ setOptions, places, routes, maps: mapsLibrary });
  await expect(whole(load("fake-key-for-tests"))).rejects.toThrow("offline");
  reset();
  expect(await whole(load("fake-key-for-tests"))).toEqual({
    places: "places-library",
    routes: "routes-library",
    maps: "maps-library",
  });
  expect(places).toHaveBeenCalledTimes(2);
  expect(setOptions).toHaveBeenCalledTimes(1);
});

test("planning#302 offline, a load starts no script request, and after reset it loads once online", async () => {
  const setOptions = vi.fn<SetOptions>();
  const places = vi.fn<() => Promise<string>>(() => Promise.resolve("places-library"));
  const routes = vi.fn<() => Promise<string>>(() => Promise.resolve("routes-library"));
  const maps = vi.fn<() => Promise<string>>(mapsLibrary);
  const { load, reset } = createLoader({ setOptions, places, routes, maps });
  Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
  try {
    const first = load("fake-key-for-tests");
    await expect(first).rejects.toThrow("no network connection");
    // planning#304: a second offline load gets the kept rejection, not a new attempt.
    expect(load("fake-key-for-tests")).toBe(first);
    expect(setOptions).not.toHaveBeenCalled();
    expect(places).not.toHaveBeenCalled();
    expect(routes).not.toHaveBeenCalled();
    expect(maps).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(navigator, "onLine");
  }
  reset();
  expect(await whole(load("fake-key-for-tests"))).toEqual({
    places: "places-library",
    routes: "routes-library",
    maps: "maps-library",
  });
  expect(setOptions).toHaveBeenCalledTimes(1);
  expect(places).toHaveBeenCalledTimes(1);
});

test("METRO-114 the real reset is exported for the provider", () => {
  expect(typeof resetLibraries).toBe("function");
});
