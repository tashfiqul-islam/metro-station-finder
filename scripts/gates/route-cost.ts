import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { firstVisitFiles, htmlPreloads, parseManifest } from "./bundle-budget.ts";

/**
 * planning#207 AC2, as the CTO ruled: a route added to the app's route table costs the first-visit files (the entry and
 * its static closure) under 100 raw bytes, and those files plus the first-visit preload under 200. `bun run
 * route-cost` builds the web client twice from the real Vite config, once as it is and once with a fixture route
 * (a tab with a typed query and its own lazy screen) written into `src/routes.tsx` by a build plugin, and compares
 * every first-visit file (the entry, its static imports and their CSS, from the Vite manifest) and every other file the
 * HTML preloads (the route table chunk and its imports). The route's own entry in the preloaded table is about 140
 * bytes, so the preload grows with each route; its bucket in `bundle-budget.ts` bounds the total. The Cloudflare and
 * service-worker plugins are left out of both builds: they do not touch the client chunks, and the builds then write
 * only to their own temporary folder. The two builds share one config, so the app's own `bun run build` output is
 * not reused.
 */
export const ROOT = resolve(import.meta.dirname, "../..");
export const WEB = join(ROOT, "apps/web");
/** What a route may add to the first-visit files, and to them plus the first-visit preload (raw bytes, exclusive). */
export const MAX_GROWTH = { firstVisit: 100, withPreload: 200 } as const;

/** The Vite config each build uses: the app's own, plus the fixture route when `ROUTE_FIXTURE` is 1. */
export const configSource = (outDir: string): string => `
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

export interface Built {
  /** Raw bytes of every first-visit file. */
  readonly firstVisit: number;
  /** Raw bytes of the other files the HTML preloads. */
  readonly preload: number;
  /** The manifest keys, to prove which build is which. */
  readonly keys: readonly string[];
}

/** Sizes a client build folder: every first-visit file from its Vite manifest. */
export async function measure(outDir: string): Promise<Built> {
  const manifest = parseManifest(
    await readFile(join(outDir, ".vite", "manifest.json"), "utf8").catch(() => null),
  );
  const first = manifest === null ? null : firstVisitFiles(manifest);
  if (manifest === null || first === null) throw new Error(`No first-visit set in ${outDir}`);
  // The files the HTML preloads download on the first visit too (planning#207): the route table and its imports.
  const html = await readFile(join(outDir, "index.html"), "utf8").catch(() => null);
  const preloaded = htmlPreloads(html).filter((file) => !first.has(file));
  const bytes = async (files: Iterable<string>) =>
    (
      await Promise.all([...files].map(async (file) => (await stat(join(outDir, file))).size))
    ).reduce((sum, size) => sum + size, 0);
  return {
    firstVisit: await bytes(first),
    preload: await bytes(preloaded),
    keys: [...manifest.keys()],
  };
}

/** Builds the client into `outDir`, with the fixture route or without it. */
export type Builder = (outDir: string, fixture: boolean) => Promise<void>;

/** Builds both clients, prints the sizes and returns 0 when the route costs under both `MAX_GROWTH` limits. */
export async function routeCostMain(build: Builder): Promise<number> {
  // The OS temp directory, not `.local/`: an editor's indexer walking the workspace holds handles on new
  // folders there, so removing them fails with EBUSY on Windows (planning#228, planning#267).
  const dir = await mkdtemp(join(tmpdir(), "route-cost-"));
  try {
    await build(join(dir, "as-is"), false);
    await build(join(dir, "with-fixture"), true);
    const before = await measure(join(dir, "as-is"));
    const after = await measure(join(dir, "with-fixture"));
    if (
      before.keys.some((key) => key.includes("route-fixture")) ||
      !after.keys.some((key) => key.includes("route-fixture"))
    )
      throw new Error("The fixture route is not in exactly the build that adds it");
    const growth = after.firstVisit - before.firstVisit;
    const withPreload = growth + after.preload - before.preload;
    console.log(
      `First visit: ${before.firstVisit} raw bytes as is, ${after.firstVisit} with a fixture route (${growth} bytes; limit under ${MAX_GROWTH.firstVisit})`,
    );
    console.log(
      `First visit with its preload: ${before.firstVisit + before.preload} raw bytes as is, ${after.firstVisit + after.preload} with a fixture route (${withPreload} bytes; limit under ${MAX_GROWTH.withPreload})`,
    );
    const problems = [
      ...(growth < MAX_GROWTH.firstVisit
        ? []
        : [
            `A route added to the table costs the first-visit files ${growth} raw bytes (limit under ${MAX_GROWTH.firstVisit})`,
          ]),
      ...(withPreload < MAX_GROWTH.withPreload
        ? []
        : [
            `A route added to the table costs the first visit and its preload ${withPreload} raw bytes (limit under ${MAX_GROWTH.withPreload})`,
          ]),
    ];
    for (const problem of problems) console.error(problem);
    return problems.length === 0 ? 0 : 1;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
