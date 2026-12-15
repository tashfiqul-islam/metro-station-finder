import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { MAX_GROWTH, ROOT, configSource, measure, routeCostMain } from "./route-cost.ts";
import type { Builder } from "./route-cost.ts";

const sunk: string[] = [];

/** Writes a client build folder: an entry with a static import and CSS, and a lazy chunk; `extra` adds a key. */
async function writeBuild(
  outDir: string,
  entryBytes: number,
  extra?: string,
  lazyBytes = 1000,
): Promise<void> {
  await mkdir(join(outDir, ".vite"), { recursive: true });
  await mkdir(join(outDir, "assets"), { recursive: true });
  await writeFile(join(outDir, "assets", "index.js"), "x".repeat(entryBytes));
  await writeFile(join(outDir, "assets", "shared.js"), "y".repeat(10));
  await writeFile(join(outDir, "assets", "index.css"), "z".repeat(5));
  await writeFile(join(outDir, "assets", "lazy.js"), "w".repeat(lazyBytes));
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
  (growth: number, preloadGrowth = 0, fixtureKey = "\u0000route-fixture.js"): Builder =>
  async (outDir, fixture) =>
    writeBuild(
      outDir,
      1000 + (fixture ? growth : 0),
      fixture ? fixtureKey : undefined,
      1000 + (fixture ? preloadGrowth : 0),
    );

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
  // The OS temp directory, not `.local/`: editors scanning the workspace make removal fail with EBUSY (planning#228).
  const dir = await mkdtemp(join(tmpdir(), "route-cost-test-"));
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

test("planning#207 a route passes under both limits; at either limit it fails by name", async () => {
  const { firstVisit, withPreload } = MAX_GROWTH;
  expect(await quietly(async () => routeCostMain(fake(0, 143)))).toEqual({ code: 0, errors: [] });
  // Just under each: 99 on the first-visit files, 99 + 100 = 199 with the preload.
  expect(await quietly(async () => routeCostMain(fake(firstVisit - 1, 100)))).toEqual({
    code: 0,
    errors: [],
  });
  expect(await quietly(async () => routeCostMain(fake(firstVisit, 0)))).toEqual({
    code: 1,
    errors: [
      `A route added to the table costs the first-visit files ${firstVisit} raw bytes (limit under ${firstVisit})`,
    ],
  });
  expect(await quietly(async () => routeCostMain(fake(0, withPreload)))).toEqual({
    code: 1,
    errors: [
      `A route added to the table costs the first visit and its preload ${withPreload} raw bytes (limit under ${withPreload})`,
    ],
  });
});

test("planning#267 both builds go to a folder in the OS temp directory, which is removed after", async () => {
  // Under `.local/` an editor's indexer holds handles on the folder, so removing it fails with EBUSY on Windows.
  const outDirs: string[] = [];
  const recording: Builder = async (outDir, fixture) => {
    outDirs.push(outDir);
    await fake(0)(outDir, fixture);
  };
  expect(await quietly(async () => routeCostMain(recording))).toEqual({ code: 0, errors: [] });
  expect(outDirs).toHaveLength(2);
  for (const outDir of outDirs) {
    expect(outDir.startsWith(join(tmpdir(), "route-cost-"))).toBe(true);
    expect(existsSync(dirname(outDir))).toBe(false);
  }
});

test("planning#207 a fixture route missing from the build that adds it fails", async () => {
  const failure = await quietly(async () => routeCostMain(fake(0, 0, "src/other.tsx"))).catch(
    (error: unknown) => error,
  );
  expect(String(failure)).toContain("The fixture route is not in exactly the build that adds it");
});
