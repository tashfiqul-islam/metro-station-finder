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
 * Bundles the offline shell worker (METRO-106, ADR-0024) as one classic script with the build's config
 * baked in. A separate small build, so the worker is not a chunk of the app, is not hashed and is not in
 * the manifest; the plugin writes it to `sw.js` once the client output exists.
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
 * Matches a Rolldown module id (an absolute path, either separator) that ends in one of the given repository paths. Each
 * path starts at `apps/web/src/` or `packages/core/src/`, is preceded by a separator, and is matched literally:
 * regex metacharacters are escaped and `/` matches either separator.
 */
const modules = (paths: readonly string[]) =>
  new RegExp(`[\\\\/](?:${paths.map(literalPath).join("|")})$`, "u");

/**
 * planning#244: the home screen's shared modules, merged into three chunks instead of about twenty. Over HTTP/1.1 every
 * first-visit request waits for one of six connections, and each pays the full round trip on a slow phone network, so
 * twenty small files cost several rounds more than three. `home-shared` holds what only screens share with Nearby.
 * `home-small` holds small modules and two stylesheets (`empty-rest.css`, and `tokens-parts.css`, which TypeScript
 * imports once so it is not copied into every chunk's stylesheet, planning#265) that the palette or the deferred shell
 * share too; `home-rest` holds the two stylesheets the map layer or the palette share. They are two groups because the map
 * layer needs only `home-rest`: one merged group measured 12,380 / 12,600 gzip in its bucket, against 11,299 with two.
 * planning#366: `home-small` also holds the small modules that left the entry for the route table (`mounted.ts`, the
 * theme and storage writers, `use-sheet.ts`, `use-toast.ts`), so no page gains a request.
 * Both are matched before `home-shared` (priority 2), so a module on two lists goes to the smaller group. The station
 * data stays in its own chunk: the map layer and the palette load it. `online.ts` stays in its own chunk:
 * `e2e/station-picker.e2e.ts` allows the `offline` event name only in a chunk named `online-*`. A module left off
 * these lists falls back to Rolldown's default split, which costs requests, never correctness.
 *
 * Any home group alone also moved React's JSX runtime and `privacy.ts` out of the entry into two small first-visit chunks
 * (Rolldown 1.4.0), about 450 gzip bytes of split cost. The `app` group (planning#244, ADR-0037) holds every module
 * the entry loads statically (Rolldown's built-in `$initial` tag), the entry's own module included, so Rolldown keeps
 * them in the one entry chunk: the first visit is one script again, and a lazy chunk imports what it shares from it.
 *
 * `includeDependenciesRecursively: false` keeps each group to the listed modules, so a group does not pull in the
 * station data or React. Rolldown's types recommend `output.strictExecutionOrder: true` with it. That option is not
 * set: it wraps every module, adds a runtime chunk and makes the route table a non-facade chunk, so the build fails
 * (`scripts/build/route-table-preload.ts`) and first-visit JS would be about 252,100 / 81,300 of 250,000 / 80,000.
 * Without it, order is safe here (ADR-0036 amendment): the build reports no circular chunk and no static import cycle;
 * no grouped module has a module-level effect outside the module (declarations and pure initialisers), and cross-chunk
 * reads are ordered because there is no chunk cycle; and on `/` the base and grouped builds load the same 458 rules
 * and give identical computed styles for all 211 elements at 412 px (light, dark) and 1,280 px. The four reordered rule
 * pairs that share a class and a property all differ in specificity.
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

// planning#171: a component or hook the React Compiler skips fails `vite build` (panicThreshold stays 'none').
const compilerGate = reactCompilerGate();

// planning#265: a dynamic import's preload list leaves out the chunks its importer already loaded statically.
const deps = preloadDeps();

export default defineConfig({
  // The owner keeps the Maps key in the repository root `.env` (git-ignored). Only `VITE_`-prefixed
  // names reach the client bundle, so the other secrets in that file stay out of it.
  envDir: "../..",
  plugins: [
    // %SITE_ORIGIN% in index.html becomes the one origin constant (METRO-122).
    siteOriginPlugin(),
    react(),
    // planning#244, planning#300 (ADR-0037): every route's page ships its first screen as HTML, hydrated by main.tsx,
    // and preloads the lazy route table and its own screen (planning#207), so they download beside the entry.
    prerenderPlugin(),
    // planning#324 (ADR-0040): the 404 page, built apart from the app, and the route pages' copies for `station/` and
    // `fare/`. After the prerender: it copies the prerendered station.html and fare.html.
    notFoundPagePlugin(),
    deps.plugin,
    babel({ presets: [reactCompilerPreset(compilerGate.options)] }),
    compilerGate.plugin,
    // planning#173: the preview and production build steps set the flag, and then a missing key fails the build.
    mapsKeyPlugin(process.env[REQUIRE_MAPS_KEY_FLAG] === "1"),
    cloudflare({ configPath: "../api/wrangler.jsonc" }),
    // METRO_SW_KILL=1 builds the worker that removes itself and its caches (the kill switch, ADR-0024).
    serviceWorkerPlugin({ bundle: bundleWorker, kill: process.env["METRO_SW_KILL"] === "1" }),
  ],
  // Client only, like the browser matrix (ADR-0031): a top-level build option is merged into the Worker
  // environment too, and a top-level target would replace the Worker's own. CSS follows the target, as
  // build.cssTarget defaults to build.target. The manifest feeds the first-visit bundle budget, which reads
  // dist/client/.vite/manifest.json (METRO-104, ADR-0035); the Worker build needs none. No modulepreload polyfill
  // (planning#185, ADR-0031 note): only Firefox 114 and Safari 16.4-16.x lack modulepreload, and they then fetch a
  // lazy chunk's imports one round trip later; behaviour is unchanged.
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
  // planning#278: an explicit SMOKE_PORT is used exactly (strictPort); otherwise the preview binds the first free port
  // from 4173 and Playwright reads the bound port from its output (scripts/smoke/smoke-port.ts).
  // planning#335: no CORS middleware, as in production (the site is same-origin only). Its `Vary: Origin` kept the
  // offline worker's install from reusing the files the page had just downloaded (a module script's request carries
  // `Origin`, the worker's does not), so every install fetched them again from the one shared preview server.
  preview: { host: "127.0.0.1", cors: false, ...previewPort(process.env) },
});
