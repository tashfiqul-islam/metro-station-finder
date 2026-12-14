import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { parseManifest } from "./bundle-budget.ts";

/**
 * planning#207 AC2: a route added to the app's route table costs the entry chunk under 100 raw bytes. The test builds
 * the web client twice from the real Vite config, once as it is and once with a fixture route (a tab with a typed
 * query and its own lazy screen) written into `src/routes.tsx` by a build plugin, and compares the entry chunks.
 * The Cloudflare and service-worker plugins are left out: they do not touch the client chunks, and the build then
 * writes only to its own temporary folder.
 */
const WEB = resolve("apps/web");
const MAX_ENTRY_GROWTH = 100;

/** The Vite config each build uses: the app's own, plus the fixture route when `ROUTE_FIXTURE` is 1. */
const configSource = (outDir: string) => `
const { default: base } = await import(${JSON.stringify(pathToFileURL(join(WEB, "vite.config.ts")).href)});
const marker = "export const routes: RouteTable = [";
let written = false;
const routeFixture = {
  name: "route-fixture",
  enforce: "pre",
  resolveId: (id) => (id === "virtual:route-fixture" ? "\\0route-fixture.js" : null),
  load: (id) => (id === "\\0route-fixture.js" ? "export default function RouteFixture() { return null; }" : null),
  transform(code, id) {
    if (!id.replaceAll("\\\\", "/").endsWith("/src/routes.tsx")) return null;
    if (!code.includes(marker)) throw new Error("The route table marker is missing from src/routes.tsx");
    written = true;
    return code.replace(
      marker,
      marker +
        'defineRoute({ path: "/fixture", title: "Fixture", nav: { label: "Fixture", icon: settings }, params: { station: stationParam }, load: () => import("virtual:route-fixture") }),',
    );
  },
  buildEnd() {
    if (!written) throw new Error("The fixture route was not written into the route table");
  },
};
const fixture = process.env.ROUTE_FIXTURE === "1";
const plugins = base.plugins
  .flat(Infinity)
  .filter((plugin) => plugin && !/^(vite-plugin-cloudflare|metro-service-worker)/.test(plugin.name));
export default {
  ...base,
  root: ${JSON.stringify(WEB)},
  logLevel: "error",
  plugins: [...(fixture ? [routeFixture] : []), ...plugins],
  environments: {
    client: {
      build: { ...base.environments.client.build, outDir: ${JSON.stringify(outDir)}, emptyOutDir: true },
    },
  },
};
`;

interface Built {
  readonly entryRaw: number;
  readonly keys: readonly string[];
}

async function buildClient(dir: string, fixture: boolean): Promise<Built> {
  const outDir = join(dir, fixture ? "with-fixture" : "as-is");
  const config = join(dir, fixture ? "with-fixture.config.mjs" : "as-is.config.mjs");
  await writeFile(config, configSource(outDir));
  const vite = join(
    dirname(createRequire(join(WEB, "package.json")).resolve("vite/package.json")),
    "bin",
    "vite.js",
  );
  const run = Bun.spawnSync(["node", vite, "build", "--config", config], {
    cwd: WEB,
    env: {
      ...process.env,
      ROUTE_FIXTURE: fixture ? "1" : "0",
      // Bun sets NODE_ENV=test, which would build React for development; the gate measures the production build.
      NODE_ENV: "production",
      // As the smoke build: no automated build reads the owner's Maps key.
      VITE_GOOGLE_MAPS_API_KEY: "fake-key-for-tests",
    },
  });
  if (run.exitCode !== 0) throw new Error(`vite build failed:\n${run.stderr.toString()}`);
  const manifest = parseManifest(await readFile(join(outDir, ".vite", "manifest.json"), "utf8"));
  const entry = manifest?.get("index.html");
  if (manifest === null || entry === undefined)
    throw new Error("The build has no index.html entry");
  return { entryRaw: (await stat(join(outDir, entry.file))).size, keys: [...manifest.keys()] };
}

test("planning#207 AC2: a route added to the table grows the entry chunk by under 100 raw bytes", async () => {
  await mkdir(".local", { recursive: true });
  const dir = await mkdtemp(resolve(".local/route-cost-"));
  try {
    const before = await buildClient(dir, false);
    const after = await buildClient(dir, true);
    // The fixture route was built: its screen is a lazy chunk of its own.
    expect(before.keys.some((key) => key.includes("route-fixture"))).toBe(false);
    expect(after.keys.some((key) => key.includes("route-fixture"))).toBe(true);
    const growth = after.entryRaw - before.entryRaw;
    console.log(
      `Entry chunk: ${before.entryRaw} raw as is, ${after.entryRaw} with the fixture route`,
    );
    expect(growth).toBeLessThan(MAX_ENTRY_GROWTH);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}, 180_000);
