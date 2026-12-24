import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  bundleMain,
  FIRST_VISIT_JS_BUDGET,
  HEAD_SCRIPT_MISSING,
  WORKER_MISSING,
  MANIFEST_FAILURE,
  NOT_FOUND_PAGE_MISSING,
  TOTAL_JS_BUDGET,
  evaluateBundle,
  firstVisitFiles,
  htmlPreloads,
  parseManifest,
  type Asset,
} from "./bundle-budget.ts";

const asset = (path: string, raw: number, gzip: number): Asset => ({ path, raw, gzip });

const MANIFEST = JSON.stringify({
  "index.html": { file: "assets/entry.js", isEntry: true, imports: ["_shared"], css: ["a.css"] },
  _shared: { file: "assets/shared.js", imports: ["index.html"] },
  "src/lazy.tsx": { file: "assets/lazy.js", imports: ["_shared"] },
});

test("parseManifest rejects a missing, unparsable or misshapen manifest", () => {
  expect(parseManifest(null)).toBeNull();
  expect(parseManifest("{")).toBeNull();
  expect(parseManifest("[]")).toBeNull();
  expect(parseManifest(JSON.stringify({ a: { file: 1 } }))).toBeNull();
  expect(parseManifest(JSON.stringify({ a: { file: "a.js", imports: [1] } }))).toBeNull();
});

test("the first visit is the entry's static closure with its CSS; a cycle ends and dynamic imports are not followed", () => {
  const manifest = parseManifest(MANIFEST);
  if (manifest === null) throw new Error("fixture manifest did not parse");
  expect(firstVisitFiles(manifest)).toEqual(
    new Set(["assets/entry.js", "a.css", "assets/shared.js"]),
  );
  const missing = parseManifest(
    JSON.stringify({ "index.html": { file: "e.js", isEntry: true, imports: ["_gone"] } }),
  );
  expect(missing === null ? "unparsed" : firstVisitFiles(missing)).toBeNull();
});

test("htmlPreloads lists script and stylesheet links, not fonts", () => {
  const html = [
    '<link rel="modulepreload" href="/assets/a.js">',
    '<link rel="stylesheet" href="/assets/b.css">',
    '<link rel="preload" as="script" href="/assets/c.js">',
    '<link rel="preload" as="font" href="/assets/d.woff2">',
  ].join("");
  expect(htmlPreloads(html)).toEqual(["assets/a.js", "assets/b.css", "assets/c.js"]);
  expect(htmlPreloads(null)).toEqual([]);
});

test("a build within both budgets passes and labels the first-visit files", () => {
  const report = evaluateBundle(
    [
      asset("assets/entry.js", 1000, 400),
      asset("assets/shared.js", 500, 200),
      asset("assets/lazy.js", 300, 100),
      asset("theme-boot.js", 50, 40),
    ],
    MANIFEST,
  );
  expect(report.problems).toEqual([]);
  expect(report.lines).toContain("  assets/lazy.js: 300 raw; 100 gzip");
  expect(report.lines).toContain("  theme-boot.js: 50 raw; 40 gzip; first-visit");
  expect(report.lines).toContain(
    `First-visit JS: 1550 bytes raw; 640 bytes gzip (budget ${FIRST_VISIT_JS_BUDGET.raw} / ${FIRST_VISIT_JS_BUDGET.gzip})`,
  );
  expect(report.lines).toContain(
    `Total JS: 1850 bytes raw; 740 bytes gzip (budget ${TOTAL_JS_BUDGET.raw} / ${TOTAL_JS_BUDGET.gzip})`,
  );
});

test("one byte over either first-visit limit fails; lazy bytes do not count there", () => {
  const firstRaw = evaluateBundle(
    [asset("assets/entry.js", FIRST_VISIT_JS_BUDGET.raw + 1, 1), asset("assets/shared.js", 0, 0)],
    MANIFEST,
  );
  expect(firstRaw.problems).toHaveLength(1);
  expect(firstRaw.problems[0]).toContain("Bundle budget exceeded for the first visit JS");
  const firstGzip = evaluateBundle(
    [asset("assets/entry.js", 1, FIRST_VISIT_JS_BUDGET.gzip + 1), asset("assets/shared.js", 0, 0)],
    MANIFEST,
  );
  expect(firstGzip.problems).toHaveLength(1);
  const lazy = evaluateBundle(
    [
      asset("assets/entry.js", 1, 1),
      asset("assets/shared.js", 1, 1),
      asset("assets/lazy.js", FIRST_VISIT_JS_BUDGET.raw, FIRST_VISIT_JS_BUDGET.gzip),
    ],
    MANIFEST,
  );
  expect(lazy.problems).toEqual([]);
});

test("one byte over either total limit fails", () => {
  const entry = asset("assets/entry.js", 1, 1);
  const shared = asset("assets/shared.js", 0, 0);
  for (const lazy of [
    asset("assets/lazy.js", TOTAL_JS_BUDGET.raw, 1),
    asset("assets/lazy.js", 1, TOTAL_JS_BUDGET.gzip),
  ]) {
    const { problems } = evaluateBundle([entry, shared, lazy], MANIFEST);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("Bundle budget exceeded for the total JS");
  }
});

test("no JS, no manifest or an unbuilt first-visit file fails closed", () => {
  expect(evaluateBundle([], MANIFEST).problems).toEqual(["No production JS artifacts found"]);
  const some = [asset("assets/entry.js", 1, 1)];
  expect(evaluateBundle(some, null).problems).toEqual([MANIFEST_FAILURE]);
  expect(evaluateBundle(some, MANIFEST).problems).toEqual([MANIFEST_FAILURE]);
});

test("a head script index.html loads but the build lacks fails closed", () => {
  const built = [asset("assets/entry.js", 1, 1), asset("assets/shared.js", 1, 1)];
  const html = '<script src="/theme-boot.js"></script>';
  expect(evaluateBundle(built, MANIFEST, html).problems).toEqual([HEAD_SCRIPT_MISSING]);
  expect(evaluateBundle(built, MANIFEST, "<p></p>").problems).toEqual([]);
});

test("a registered worker the build lacks fails closed", () => {
  const built = [asset("assets/entry.js", 1, 1), asset("assets/shared.js", 1, 1)];
  expect(evaluateBundle(built, MANIFEST, null, true).problems).toEqual([WORKER_MISSING]);
  const withWorker = [...built, asset("sw.js", 1, 1)];
  expect(evaluateBundle(withWorker, MANIFEST, null, true).problems).toEqual([]);
});

test("bundleMain reads a real build folder and fails when a chunk registers a worker the build lacks", async () => {
  const root = await mkdtemp(join(tmpdir(), "metro-bundle-"));
  try {
    await mkdir(join(root, ".vite"), { recursive: true });
    await mkdir(join(root, "assets"), { recursive: true });
    await writeFile(
      join(root, ".vite", "manifest.json"),
      JSON.stringify({ "index.html": { file: "assets/entry.js", isEntry: true } }),
    );
    await writeFile(join(root, "index.html"), '<script src="/assets/entry.js"></script>');
    await writeFile(join(root, "assets", "entry.js"), "console.log(1);\n");
    await writeFile(join(root, "404.html"), "<!doctype html><title>Page not found</title>");
    await mkdir(join(root, "assets", "lazy"));
    await writeFile(join(root, "assets", "lazy", "big.js"), `${"1;".repeat(50)}\n`);
    const log = jest.spyOn(console, "log").mockImplementation(() => {});
    expect(await bundleMain([root])).toBe(0);
    // Largest first.
    expect(log.mock.calls.slice(1, 3).map(([line]) => String(line).trim().split(":")[0])).toEqual([
      "assets/lazy/big.js",
      "assets/entry.js",
    ]);
    await writeFile(
      join(root, "assets", "entry.js"),
      'navigator.serviceWorker.register("/sw.js");\n',
    );
    expect(await bundleMain([root])).toBe(1);
    await writeFile(join(root, "sw.js"), "self;\n");
    expect(await bundleMain([root])).toBe(0);
    // A build without its 404 page fails with the fixed message, as does one whose first visit cannot be computed.
    await rm(join(root, "404.html"));
    const error = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await bundleMain([root])).toBe(1);
    expect(error.mock.calls).toEqual([[NOT_FOUND_PAGE_MISSING]]);
    await rm(join(root, "index.html"));
    await rm(join(root, ".vite"), { recursive: true });
    expect(await bundleMain([root])).toBe(1);
    expect(error).toHaveBeenCalledWith(MANIFEST_FAILURE);
  } finally {
    jest.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  }
});
