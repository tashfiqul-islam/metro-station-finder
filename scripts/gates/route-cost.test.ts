import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { MAX_GROWTH, ROOT, configSource, measure, routeCostMain } from "./route-cost.ts";
import type { Builder } from "./route-cost.ts";

const sunk: string[] = [];

/** Writes a client build folder: an entry with a static import and CSS, and a lazy chunk; `extra` adds a key. */
async function writeBuild(outDir: string, entryBytes: number, extra?: string): Promise<void> {
  await mkdir(join(outDir, ".vite"), { recursive: true });
  await mkdir(join(outDir, "assets"), { recursive: true });
  await writeFile(join(outDir, "assets", "index.js"), "x".repeat(entryBytes));
  await writeFile(join(outDir, "assets", "shared.js"), "y".repeat(10));
  await writeFile(join(outDir, "assets", "index.css"), "z".repeat(5));
  await writeFile(join(outDir, "assets", "lazy.js"), "w".repeat(1000));
  // The HTML preloads the lazy chunk, and the entry, which is counted once, as first-visit.
  await writeFile(
    join(outDir, "index.html"),
    '<link rel="modulepreload" href="/assets/lazy.js"><link rel="modulepreload" href="/assets/index.js">',
  );
  await writeFile(
    join(outDir, ".vite", "manifest.json"),
    JSON.stringify({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        imports: ["_shared.js"],
        css: ["assets/index.css"],
        dynamicImports: ["src/routes.tsx"],
      },
      "_shared.js": { file: "assets/shared.js" },
      "src/routes.tsx": { file: "assets/lazy.js", isDynamicEntry: true },
      ...(extra === undefined ? {} : { [extra]: { file: "assets/lazy.js" } }),
    }),
  );
}

/** A builder that writes fixture folders instead of running Vite. */
const fake =
  (growth: number, fixtureKey = "\u0000route-fixture.js"): Builder =>
  async (outDir, fixture) =>
    writeBuild(outDir, 1000 + (fixture ? growth : 0), fixture ? fixtureKey : undefined);

async function quietly(run: () => Promise<number>): Promise<{ code: number; errors: string[] }> {
  const log = console.log;
  const error = console.error;
  const errors: string[] = [];
  console.log = (line: string) => void sunk.push(line);
  console.error = (line: string) => void errors.push(line);
  try {
    return { code: await run(), errors };
  } finally {
    console.log = log;
    console.error = error;
  }
}

test("planning#207 the repository root is resolved from the script, not the working directory", () => {
  expect(ROOT).toBe(resolve(import.meta.dirname, "../.."));
});

test("planning#207 the build config imports the app's Vite config and writes the fixture route into the table", () => {
  const source = configSource("/tmp/out");
  expect(source).toContain("apps/web/vite.config.ts");
  expect(source).toContain('const marker = "export const routes: RouteTable = [";');
  expect(source).toContain('outDir: "/tmp/out"');
  expect(source).toContain("vite-plugin-cloudflare|metro-service-worker");
});

test("planning#207 measure sums every first-visit file: the entry, its static imports and their CSS", async () => {
  await mkdir(join(ROOT, ".local"), { recursive: true });
  const dir = await mkdtemp(join(ROOT, ".local", "route-cost-test-"));
  try {
    await writeBuild(dir, 1000);
    expect(await measure(dir)).toEqual({
      firstVisit: 1000 + 10 + 5,
      preload: 1000,
      keys: ["index.html", "_shared.js", "src/routes.tsx"],
    });
    const missing = await measure(join(dir, "missing")).catch((error: unknown) => error);
    expect(String(missing)).toContain("No first-visit set in");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("planning#207 a route that grows the first visit by under the limit passes; at the limit it fails", async () => {
  expect(await quietly(async () => routeCostMain(fake(0)))).toEqual({ code: 0, errors: [] });
  expect(await quietly(async () => routeCostMain(fake(MAX_GROWTH - 1)))).toEqual({
    code: 0,
    errors: [],
  });
  expect(await quietly(async () => routeCostMain(fake(MAX_GROWTH)))).toEqual({
    code: 1,
    errors: [
      `A route added to the table costs the first visit ${MAX_GROWTH} raw bytes (limit under ${MAX_GROWTH})`,
    ],
  });
});

test("planning#207 a fixture route missing from the build that adds it fails", async () => {
  const failure = await quietly(async () => routeCostMain(fake(0, "src/other.tsx"))).catch(
    (error: unknown) => error,
  );
  expect(String(failure)).toContain("The fixture route is not in exactly the build that adds it");
});
