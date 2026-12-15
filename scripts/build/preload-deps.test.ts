import { preloadDeps } from "./preload-deps.ts";

const chunk = (fileName: string, imports: string[] = []) => ({
  type: "chunk" as const,
  fileName,
  facadeModuleId: null,
  imports,
});

/** An entry that imports the JSX runtime; a route table that imports the entry and a station chunk. */
const BUNDLE = {
  "assets/index.js": chunk("assets/index.js", ["assets/jsx.js"]),
  "assets/jsx.js": chunk("assets/jsx.js"),
  "assets/routes.js": chunk("assets/routes.js", ["assets/index.js", "assets/station.js"]),
  "assets/station.js": chunk("assets/station.js"),
  "assets/index.css": { type: "asset" as const },
};

/** A screen's list as Vite writes it in the route table: the screen, a chunk of its own and the table's imports. */
const SCREEN_DEPS = [
  "assets/screen.js",
  "assets/jsx.js",
  "assets/index.js",
  "assets/station.js",
  "assets/own.js",
];

/**
 * Records a copy of the bundle, then empties the copy: Rolldown's bundle view is not to be read after its hook
 * returns, so `resolveDependencies` must answer from what the hook kept.
 */
const recorded = () => {
  const deps = preloadDeps();
  const view: Record<string, (typeof BUNDLE)[keyof typeof BUNDLE]> = { ...BUNDLE };
  deps.plugin.generateBundle.handler(null, view);
  for (const file of Object.keys(view)) Reflect.deleteProperty(view, file);
  return deps;
};

test("planning#265 a dynamic import's preload list leaves out every chunk its importer loads statically", () => {
  const { resolveDependencies } = recorded();
  expect(
    resolveDependencies("assets/screen.js", SCREEN_DEPS, {
      hostId: "assets/routes.js",
      hostType: "js",
    }),
  ).toEqual(["assets/screen.js", "assets/own.js"]);
  // From the entry only its own closure is dropped: the station chunk is not loaded yet.
  expect(
    resolveDependencies("assets/screen.js", SCREEN_DEPS, {
      hostId: "assets/index.js",
      hostType: "js",
    }),
  ).toEqual(["assets/screen.js", "assets/station.js", "assets/own.js"]);
});

test("planning#265 the HTML entry's preloads are kept whole: nothing has run before them", () => {
  const { resolveDependencies } = preloadDeps();
  expect(
    resolveDependencies("assets/index.js", ["assets/jsx.js"], {
      hostId: "index.html",
      hostType: "html",
    }),
  ).toEqual(["assets/jsx.js"]);
});

test("planning#265 with no bundle recorded, or a host the bundle lacks, the build fails", () => {
  expect(() =>
    preloadDeps().resolveDependencies("assets/screen.js", SCREEN_DEPS, {
      hostId: "assets/routes.js",
      hostType: "js",
    }),
  ).toThrow("preload-deps: no client bundle recorded");
  expect(() =>
    recorded().resolveDependencies("assets/screen.js", SCREEN_DEPS, {
      hostId: "assets/gone.js",
      hostType: "js",
    }),
  ).toThrow("preload-deps: the bundle has no chunk assets/gone.js");
});

test("planning#265 the plugin runs in the client build only, before Vite's own generateBundle", () => {
  const { plugin } = preloadDeps();
  expect(plugin.apply).toBe("build");
  expect(plugin.generateBundle.order).toBe("pre");
  expect(plugin.applyToEnvironment({ name: "client" })).toBe(true);
  expect(plugin.applyToEnvironment({ name: "metro_station_finder" })).toBe(false);
});
