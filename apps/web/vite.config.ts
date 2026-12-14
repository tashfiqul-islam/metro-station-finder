import { cloudflare } from "@cloudflare/vite-plugin";
import babel from "@rolldown/plugin-babel";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import { build, defineConfig } from "vite";

import { BROWSER_TARGETS } from "../../scripts/build/browser-targets.ts";
import { mapsKeyPlugin, REQUIRE_MAPS_KEY_FLAG } from "../../scripts/build/maps-key.ts";
import { reactCompilerGate } from "../../scripts/build/react-compiler-gate.ts";
import { routeTablePreloadPlugin } from "../../scripts/build/route-table-preload.ts";
import { siteOriginPlugin } from "../../scripts/build/site-origin.ts";
import { serviceWorkerPlugin, type WorkerConfig } from "../../scripts/build/sw-plugin.ts";
import { smokePort } from "../../scripts/smoke/smoke-port.ts";

/**
 * Bundles the offline shell worker (METRO-106, ADR-0023) as one classic script with the build's config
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

// planning#171: a component or hook the React Compiler skips fails `vite build` (panicThreshold stays 'none').
const compilerGate = reactCompilerGate();

export default defineConfig({
  // The owner keeps the Maps key in the repository root `.env` (git-ignored). Only `VITE_`-prefixed
  // names reach the client bundle, so the other secrets in that file stay out of it.
  envDir: "../..",
  plugins: [
    // %SITE_ORIGIN% in index.html becomes the one origin constant (METRO-122).
    siteOriginPlugin(),
    react(),
    // planning#207, planning#244: the lazy route table and the home screen download beside the entry, not after it.
    routeTablePreloadPlugin(),
    babel({ presets: [reactCompilerPreset(compilerGate.options)] }),
    compilerGate.plugin,
    // planning#173: the preview and production build steps set the flag, and then a missing key fails the build.
    mapsKeyPlugin(process.env[REQUIRE_MAPS_KEY_FLAG] === "1"),
    cloudflare({ configPath: "../api/wrangler.jsonc" }),
    // METRO_SW_KILL=1 builds the worker that removes itself and its caches (the kill switch, ADR-0023).
    serviceWorkerPlugin({ bundle: bundleWorker, kill: process.env["METRO_SW_KILL"] === "1" }),
  ],
  // Client only, like the browser matrix (ADR-0031): a top-level build option is merged into the Worker
  // environment too, and a top-level target would replace the Worker's own. CSS follows the target, as
  // build.cssTarget defaults to build.target. The manifest feeds the first-visit bundle budget, which reads
  // dist/client/.vite/manifest.json (METRO-104, ADR-0020); the Worker build needs none. No modulepreload polyfill
  // (planning#185, ADR-0031 note): only Firefox 114 and Safari 16.4-16.x lack modulepreload, and they then fetch a
  // lazy chunk's imports one round trip later; behaviour is unchanged.
  environments: {
    client: {
      build: { target: BROWSER_TARGETS, manifest: true, modulePreload: { polyfill: false } },
    },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  // METRO-130: SMOKE_PORT (set by scripts/smoke/smoke.ts) picks the preview port; strictPort makes a clash fail loudly.
  preview: { host: "127.0.0.1", port: smokePort(process.env), strictPort: true },
});
