import { cloudflare } from "@cloudflare/vite-plugin";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { build, defineConfig } from "vite";

import { BROWSER_TARGETS } from "../../scripts/build/browser-targets.ts";
import { mapsKeyPlugin, REQUIRE_MAPS_KEY_FLAG } from "../../scripts/build/maps-key.ts";
import { notFoundPagePlugin } from "../../scripts/build/not-found-page.ts";
import { preloadDeps } from "../../scripts/build/preload-deps.ts";
import { prerenderPlugin } from "../../scripts/build/prerender.ts";
import { reactCompilerGate } from "../../scripts/build/react-compiler-gate.ts";
import { siteOriginPlugin } from "../../scripts/build/site-origin.ts";
import { serviceWorkerPlugin, type WorkerConfig } from "../../scripts/build/sw-plugin.ts";
import { previewPort } from "../../scripts/smoke/smoke-port.ts";

/**
 * Bundles the offline shell worker as one classic script with the build's config baked in. A separate small build, so
 * the worker is not a chunk of the app, is not hashed and is not in the manifest.
 */
async function bundleWorker(config: WorkerConfig): Promise<string> {
  const result = await build({
    configFile: false,
    root: import.meta.dirname,
    logLevel: "silent",
    publicDir: false,
    define: { SW_CONFIG: JSON.stringify(config) },
    build: {
      write: false,
      minify: true,
      target: "es2022",
      lib: { entry: "src/sw/sw.ts", formats: ["iife"], name: "metroShellWorker" },
    },
  });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) =>
    "output" in item ? item.output : [],
  );
  const chunk = outputs.find((output) => output.type === "chunk");
  if (chunk === undefined) throw new Error("The offline shell worker produced no script");
  return chunk.code;
}

/** A repository path as a regex source: metacharacters escaped, and `/` matching either separator. */
const literalPath = (path: string) =>
  path.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&").replaceAll("/", "[\\\\/]");

/**
 * Matches a Rolldown module id (an absolute path, either separator) that ends in one of the given repository paths.
 */
const modules = (paths: readonly string[]) =>
  new RegExp(`[\\\\/](?:${paths.map(literalPath).join("|")})$`, "u");

/**
 * The home screen's shared modules, merged into three chunks instead of about twenty: each first-visit request waits
 * for a connection and pays the full round trip on a slow phone network. `home-shared` holds what only screens share
 * with Nearby; `home-small` holds small modules and two stylesheets that the palette or the deferred shell share too;
 * `home-rest` holds the two stylesheets the map layer or the palette share, apart because the map layer needs only
 * those. `home-small` and `home-rest` are matched before `home-shared`, so a module on two lists goes to the smaller
 * group. A module left off these lists falls back to Rolldown's default split, which costs requests, never
 * correctness. `online.ts` stays in its own chunk: `e2e/station-picker.e2e.ts` allows the `offline` event name only
 * in a chunk named `online-*`.
 *
 * The `app` group holds every module the entry loads statically (Rolldown's built-in `$initial` tag), so the first
 * visit is one script; without it a home group moves shared modules out of the entry into small extra chunks.
 *
 * `includeDependenciesRecursively: false` keeps each group to the listed modules. Rolldown's types recommend
 * `output.strictExecutionOrder: true` with it. That option stays off: it makes the route table a non-facade chunk, so
 * `scripts/build/route-table-preload.ts` fails the build, and it grows the first visit. Order is safe without it
 * (ADR-0036).
 */
const FIRST_SCREEN_GROUPS = [
  { name: "app", priority: 0, tags: ["$initial" as const] },
  {
    name: "home-small",
    priority: 2,
    includeDependenciesRecursively: false,
    test: modules([
      "apps/web/src/icons/shapes/alert.ts",
      "apps/web/src/icons/shapes/search.ts",
      "apps/web/src/icons/shapes/x.ts",
      "apps/web/src/icons/shapes/map-pin.ts",
      "apps/web/src/stations/stop.ts",
      "apps/web/src/stations/match.ts",
      "apps/web/src/ui/reveal-option.ts",
      "apps/web/src/shell/mounted.ts",
      "apps/web/src/theme/theme.ts",
      "apps/web/src/storage.ts",
      "apps/web/src/shell/use-sheet.ts",
      "apps/web/src/shell/use-toast.ts",
      "apps/web/src/styles/components/empty-rest.css",
      "apps/web/src/styles/tokens-parts.css",
      "packages/core/src/geo/distance.ts",
    ]),
  },
  {
    name: "home-rest",
    priority: 2,
    includeDependenciesRecursively: false,
    test: modules([
      "apps/web/src/styles/components/button-rest.css",
      "apps/web/src/styles/fonts-mono.css",
    ]),
  },
  {
    name: "home-shared",
    priority: 1,
    includeDependenciesRecursively: false,
    test: modules([
      "apps/web/src/icons/shapes/chevron-right.ts",
      "apps/web/src/icons/shapes/external-link.ts",
      "apps/web/src/icons/shapes/navigation.ts",
      "apps/web/src/shell/map/overlay.ts",
      "apps/web/src/ui/Price.tsx",
      "apps/web/src/features/nearest-station/copy.ts",
      "apps/web/src/features/nearest-station/format.ts",
      "packages/core/src/fares/fare.ts",
      "packages/core/src/fares/quote-fare.ts",
      "apps/web/src/features/station-picker/station-facts.ts",
      "apps/web/src/features/station-picker/copy.ts",
      "apps/web/src/features/station-picker/show-on-map.ts",
      "packages/core/src/geo/pace.ts",
      "apps/web/src/preferences/pace.ts",
      "apps/web/src/features/place-search/recents.ts",
      "apps/web/src/styles/components/roundel.css",
      "apps/web/src/styles/components/fields.css",
      "apps/web/src/styles/components/result.css",
      "apps/web/src/styles/components/search.css",
      "apps/web/src/styles/components/notice.css",
      "apps/web/src/styles/components/ticket.css",
      "apps/web/src/styles/components/typography.css",
    ]),
  },
];

// A component or hook the React Compiler skips fails `vite build` (panicThreshold stays 'none').
const compilerGate = reactCompilerGate();

// A dynamic import's preload list leaves out the chunks its importer already loaded statically.
const deps = preloadDeps();

export default defineConfig({
  // The Maps key is in the repository root `.env` (git-ignored). Only `VITE_`-prefixed names reach the client bundle,
  // so the other secrets in that file stay out of it.
  envDir: "../..",
  plugins: [
    // %SITE_ORIGIN% in index.html becomes the one origin constant.
    siteOriginPlugin(),
    react(),
    // Every route's page ships its first screen as HTML, hydrated by main.tsx, and preloads the lazy route table and
    // its own screen, so they download beside the entry.
    prerenderPlugin(),
    // The 404 page, built apart from the app, and the route pages' copies for `station/` and `fare/`. After the
    // prerender: it copies the prerendered station.html and fare.html.
    notFoundPagePlugin(),
    deps.plugin,
    babel({ presets: [reactCompilerPreset(compilerGate.options)] }),
    compilerGate.plugin,
    // The preview and production build steps set the flag, and then a missing key fails the build.
    mapsKeyPlugin(process.env[REQUIRE_MAPS_KEY_FLAG] === "1"),
    cloudflare({ configPath: "../api/wrangler.jsonc" }),
    // METRO_SW_KILL=1 builds the worker that removes itself and its caches (the kill switch).
    serviceWorkerPlugin({ bundle: bundleWorker, kill: process.env["METRO_SW_KILL"] === "1" }),
  ],
  // Client only: a top-level build option is merged into the Worker environment too, and would replace the Worker's
  // own target. The manifest feeds the first-visit bundle budget, which reads dist/client/.vite/manifest.json. No
  // modulepreload polyfill: the oldest supported browsers without modulepreload fetch a lazy chunk's imports one
  // round trip later, with the same behaviour.
  environments: {
    client: {
      build: {
        target: BROWSER_TARGETS,
        manifest: true,
        modulePreload: { polyfill: false, resolveDependencies: deps.resolveDependencies },
        rolldownOptions: { output: { codeSplitting: { groups: FIRST_SCREEN_GROUPS } } },
      },
    },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  // An explicit SMOKE_PORT is used exactly (strictPort); otherwise the preview binds the first free port from 4173
  // and Playwright reads the bound port from its output (scripts/smoke/smoke-port.ts). No CORS middleware, as in
  // production: its `Vary: Origin` keeps the offline worker's install from reusing the files the page has just
  // downloaded.
  preview: { host: "127.0.0.1", cors: false, ...previewPort(process.env) },
});
