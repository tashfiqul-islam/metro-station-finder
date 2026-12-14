import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  FIRST_VISIT_CSS_BUDGET,
  FIRST_VISIT_JS_BUDGET,
  HEAD_SCRIPT_MISSING,
  LAZY_MODEL,
  LAZY_SCREEN_LIMITS,
  MANIFEST_FAILURE,
  MAP_LAYER_LIMIT,
  MANIFEST_STALE,
  DEFERRED_SHELL_LIMIT,
  TOTAL_LAZY_CEILING,
  WORKER_LIMIT,
  WORKER_MISSING,
  bundleMain,
  collectAssets,
  evaluateBundle,
  firstVisitFiles,
  parseManifest,
  type Asset,
  type LazyModel,
} from "./bundle-budget.ts";

const asset = (path: string, raw: number, gzip: number): Asset => ({ path, raw, gzip });
const manifest = (value: unknown) => JSON.stringify(value);
const SCREEN = "src/features/nearby/Nearby.tsx";
const SCREEN_GZIP = LAZY_SCREEN_LIMITS.get(SCREEN)?.gzip ?? 0;
const SCREEN_RAW = LAZY_SCREEN_LIMITS.get(SCREEN)?.raw ?? 0;
const SHELL_GZIP = DEFERRED_SHELL_LIMIT.gzip;
const SHELL_RAW = DEFERRED_SHELL_LIMIT.raw;
const ROUTE = "src/features/route/Route.tsx";
const LAYER = "src/shell/map/MapLayer.tsx";
/** Nearby and a second screen, to test what two screens share. */
const TWO_SCREENS: LazyModel = {
  ...LAZY_MODEL,
  screens: new Map([
    ...LAZY_SCREEN_LIMITS,
    [ROUTE, { name: "route", raw: SCREEN_RAW, gzip: SCREEN_GZIP }],
  ]),
};
const JS_OVER = `Bundle budget exceeded for the first visit JS: ${FIRST_VISIT_JS_BUDGET.raw} raw / ${FIRST_VISIT_JS_BUDGET.gzip} gzip bytes`;
const CSS_OVER = `Bundle budget exceeded for the first visit CSS: ${FIRST_VISIT_CSS_BUDGET.raw} raw / ${FIRST_VISIT_CSS_BUDGET.gzip} gzip bytes`;
const SCREEN_OVER = `Lazy screen limit exceeded for nearby: ${SCREEN_RAW} raw / ${SCREEN_GZIP} gzip bytes`;
const ROUTE_OVER = `Lazy screen limit exceeded for route: ${SCREEN_RAW} raw / ${SCREEN_GZIP} gzip bytes`;
const SHELL_OVER = `Deferred shell limit exceeded: ${SHELL_RAW} raw / ${SHELL_GZIP} gzip bytes`;
const TOTAL_OVER = `Total lazy ceiling exceeded: ${TOTAL_LAZY_CEILING.raw} raw / ${TOTAL_LAZY_CEILING.gzip} gzip bytes`;
const LAYER_OVER = `Map layer limit exceeded: ${MAP_LAYER_LIMIT.raw} raw / ${MAP_LAYER_LIMIT.gzip} gzip bytes`;
const WORKER_OVER = `Worker limit exceeded: ${WORKER_LIMIT.raw} raw / ${WORKER_LIMIT.gzip} gzip bytes`;
const unclassified = (...keys: string[]) =>
  `Unclassified lazy chunk, add it to the per-screen limits or the deferred shell roots (ADR-0029): ${keys.join(", ")}`;

/**
 * index.html entry with one static chunk and CSS, a lazy screen (Nearby) with its own CSS, a lazy shared
 * dynamic entry (reveal) and a Rollup common chunk the screen imports.
 */
const SPLIT = manifest({
  "index.html": {
    file: "assets/index.js",
    isEntry: true,
    imports: ["_shared.js"],
    dynamicImports: [SCREEN, "src/theme/reveal.ts"],
    css: ["assets/index.css"],
  },
  "_shared.js": { file: "assets/shared.js", imports: [], css: ["assets/shared.css"] },
  [SCREEN]: {
    file: "assets/lazy.js",
    isDynamicEntry: true,
    imports: ["_shared.js", "_common.js"],
    css: ["assets/lazy.css"],
  },
  "src/theme/reveal.ts": {
    file: "assets/reveal.js",
    isDynamicEntry: true,
    imports: ["_common.js"],
  },
  "_common.js": { file: "assets/common.js", imports: [] },
});

async function fixture(run: (root: string) => Promise<void>) {
  await mkdir(".local", { recursive: true });
  const root = await mkdtemp(resolve(".local/bundle-"));
  try {
    await mkdir(join(root, "assets"));
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

interface Sizes {
  readonly indexJs?: readonly [number, number];
  readonly indexCss?: readonly [number, number];
  readonly screenJsRaw?: number;
  readonly screenJsGzip?: number;
  readonly screenCssGzip?: number;
  readonly sharedRaw?: number;
  readonly sharedGzip?: number;
}

/** The SPLIT build with chosen sizes. Defaults are small and far under every limit. */
function build({
  indexJs = [1000, 400],
  indexCss = [10, 10],
  screenJsRaw = 2000,
  screenJsGzip = 100,
  screenCssGzip = 30,
  sharedRaw = 40,
  sharedGzip = 40,
}: Sizes = {}): Asset[] {
  return [
    asset("assets/index.js", ...indexJs),
    asset("assets/index.css", ...indexCss),
    asset("assets/shared.js", 500, 200),
    asset("assets/shared.css", 20, 20),
    asset("assets/lazy.js", screenJsRaw, screenJsGzip),
    asset("assets/lazy.css", 30, screenCssGzip),
    asset("assets/reveal.js", sharedRaw, sharedGzip),
    asset("assets/common.js", 50, 50),
  ];
}

const lineOf = (lines: readonly string[], start: string) => lines.find((l) => l.startsWith(start));

interface Size {
  readonly raw: number;
  readonly gzip: number;
}

/** Nearby and Route each import the same `_both.js` chunk and nothing else. */
const SHARING = manifest({
  "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [SCREEN, ROUTE] },
  [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, imports: ["_both.js"] },
  [ROUTE]: { file: "assets/route.js", isDynamicEntry: true, imports: ["_both.js"] },
  "_both.js": { file: "assets/both.js" },
});
const sharing = (nearby: Size, route: Size) => [
  asset("assets/index.js", 100, 50),
  asset("assets/nearby.js", nearby.raw, nearby.gzip),
  asset("assets/route.js", route.raw, route.gzip),
  asset("assets/both.js", 30_000, 9000),
];

/** One lazy chunk under `key` and the entry. */
const alone = (key: string, file: string, size: readonly [number, number]) => {
  const one = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [key] },
    [key]: { file, isDynamicEntry: true },
  });
  return evaluateBundle([asset("assets/index.js", 100, 50), asset(file, ...size)], one);
};

test("the limits are pinned: first-visit JS 250000 / 80000 and CSS 20000 / 6000, screens nearby 120000 / 30000, fare 56700 / 18800, settings 29100 / 9300 and station 43100 / 16400, deferred shell 32000 / 14000, map layer 28400 / 10600, total lazy 196500 / 65200, worker 6000 / 2800", () => {
  expect(FIRST_VISIT_JS_BUDGET).toEqual({ raw: 250_000, gzip: 80_000 });
  expect(FIRST_VISIT_CSS_BUDGET).toEqual({ raw: 20_000, gzip: 6_000 });
  expect([...LAZY_SCREEN_LIMITS]).toEqual([
    [SCREEN, { name: "nearby", raw: 120_000, gzip: 30_000 }],
    ["src/features/fare/FareScreen.tsx", { name: "fare", raw: 56_700, gzip: 18_800 }],
    ["src/features/settings/SettingsScreen.tsx", { name: "settings", raw: 29_100, gzip: 9_300 }],
    ["src/features/station/StationScreen.tsx", { name: "station", raw: 43_100, gzip: 16_400 }],
  ]);
  expect(DEFERRED_SHELL_LIMIT).toEqual({ raw: 32_000, gzip: 14_000 });
  expect(MAP_LAYER_LIMIT).toEqual({ raw: 28_400, gzip: 10_600 });
  expect(TOTAL_LAZY_CEILING).toEqual({ raw: 196_500, gzip: 65_200 });
  expect(WORKER_LIMIT).toEqual({ raw: 6_000, gzip: 2_800 });
});

test("collectAssets lists nested JS and CSS largest first and ignores other files", () =>
  fixture(async (root) => {
    await writeFile(join(root, "assets", "small.js"), "a");
    await writeFile(join(root, "assets", "big.css"), "b".repeat(50));
    await writeFile(join(root, "index.html"), "<p></p>");
    const assets = await collectAssets(root);
    expect(assets.map((a) => [a.path, a.raw])).toEqual([
      ["assets/big.css", 50],
      ["assets/small.js", 1],
    ]);
    expect(assets[0]?.gzip).toBeGreaterThan(0);
  }));

test("parseManifest accepts the Vite shape and rejects everything else", () => {
  expect(parseManifest(SPLIT)?.get("index.html")?.isEntry).toBe(true);
  expect(parseManifest(manifest({ a: { file: "x.js" } }))?.get("a")).toEqual({
    file: "x.js",
    imports: [],
    css: [],
    isEntry: false,
  });
  for (const bad of [
    null,
    "not json",
    "[]",
    "null",
    manifest({ a: 1 }),
    manifest({ a: null }),
    manifest({ a: {} }),
    manifest({ a: { file: 3 } }),
    manifest({ a: { file: "x.js", imports: "b" } }),
    manifest({ a: { file: "x.js", imports: [1] } }),
    manifest({ a: { file: "x.js", css: {} } }),
  ])
    expect(parseManifest(bad), String(bad)).toBeNull();
});

test("firstVisitFiles follows transitive imports, counts a shared chunk once and survives a cycle; null without an entry or with a dangling import", () => {
  const files = firstVisitFiles(
    parseManifest(
      manifest({
        "index.html": { file: "e.js", isEntry: true, imports: ["_a.js", "_b.js"] },
        "_a.js": { file: "a.js", imports: ["_c.js", "_b.js"] },
        "_b.js": { file: "b.js", imports: ["_c.js"] },
        "_c.js": { file: "c.js", imports: ["_a.js", "index.html"] },
      }),
    ) ?? new Map(),
  );
  expect(files).toEqual(new Set(["a.js", "b.js", "c.js", "e.js"]));
  for (const value of [
    {},
    { "index.html": { file: "e.js" } },
    { "other.html": { file: "e.js", isEntry: true } },
    { "index.html": { file: "e.js", isEntry: true, imports: ["_gone.js"] } },
  ])
    expect(firstVisitFiles(parseManifest(manifest(value)) ?? new Map())).toBeNull();
});

test("evaluateBundle marks each file with its class, prints every total and passes", () => {
  const report = evaluateBundle(build(), SPLIT);
  expect(report.problems).toEqual([]);
  expect(report.lines).toEqual([
    "Production JS/CSS files, largest first (raw / gzip bytes):",
    "  assets/lazy.js: 2000 raw; 100 gzip; lazy (nearby)",
    "  assets/index.js: 1000 raw; 400 gzip; first-visit",
    "  assets/shared.js: 500 raw; 200 gzip; first-visit",
    "  assets/common.js: 50 raw; 50 gzip; lazy (deferred-shell, nearby)",
    "  assets/reveal.js: 40 raw; 40 gzip; lazy (deferred-shell)",
    "  assets/lazy.css: 30 raw; 30 gzip; lazy (nearby)",
    "  assets/shared.css: 20 raw; 20 gzip; first-visit",
    "  assets/index.css: 10 raw; 10 gzip; first-visit",
    "First-visit JS: 1500 bytes raw; 600 bytes gzip (budget 250000 / 80000)",
    "First-visit CSS: 30 bytes raw; 30 bytes gzip (budget 20000 / 6000)",
    "Lazy screen nearby: 2080 bytes raw (limit 120000; 1.7 percent used); 180 bytes gzip (limit 30000; 0.6 percent used)",
    "Lazy screen fare: 0 bytes raw (limit 56700; 0.0 percent used); 0 bytes gzip (limit 18800; 0.0 percent used)",
    "Lazy screen settings: 0 bytes raw (limit 29100; 0.0 percent used); 0 bytes gzip (limit 9300; 0.0 percent used)",
    "Lazy screen station: 0 bytes raw (limit 43100; 0.0 percent used); 0 bytes gzip (limit 16400; 0.0 percent used)",
    "Deferred shell: 90 bytes raw (limit 32000; 0.3 percent used); 90 bytes gzip (limit 14000; 0.6 percent used)",
    "Map layer: 0 bytes raw (limit 28400; 0.0 percent used); 0 bytes gzip (limit 10600; 0.0 percent used)",
    "Total lazy: 2120 bytes raw (ceiling 196500; 1.1 percent used); 220 bytes gzip (ceiling 65200; 0.3 percent used)",
  ]);
});

test("first-visit JS and CSS: exactly at the limit passes, one byte over raw or gzip fails that budget alone", () => {
  // index.js + shared.js (500 / 200) are the first-visit JS; index.css + shared.css (20 / 20) the CSS.
  const js = [FIRST_VISIT_JS_BUDGET.raw - 500, FIRST_VISIT_JS_BUDGET.gzip - 200] as const;
  const css = [FIRST_VISIT_CSS_BUDGET.raw - 20, FIRST_VISIT_CSS_BUDGET.gzip - 20] as const;
  expect(evaluateBundle(build({ indexJs: js, indexCss: css }), SPLIT).problems).toEqual([]);
  for (const [sizes, problem] of [
    [{ indexJs: [js[0] + 1, js[1]] }, JS_OVER],
    [{ indexJs: [js[0], js[1] + 1] }, JS_OVER],
    [{ indexCss: [css[0] + 1, css[1]] }, CSS_OVER],
    [{ indexCss: [css[0], css[1] + 1] }, CSS_OVER],
  ] as const)
    expect(evaluateBundle(build(sizes), SPLIT).problems, JSON.stringify(sizes)).toEqual([problem]);
});

test("a lazy screen counts its JS, CSS and common chunks: at its limit it passes, one byte over raw or gzip fails it alone", () => {
  // lazy.css and common.js add 80 raw / 80 gzip to lazy.js.
  const at = { screenJsRaw: SCREEN_RAW - 80, screenJsGzip: SCREEN_GZIP - 80 };
  expect(evaluateBundle(build(at), SPLIT).problems).toEqual([]);
  for (const sizes of [
    { ...at, screenJsRaw: at.screenJsRaw + 1 },
    { ...at, screenJsGzip: at.screenJsGzip + 1 },
    { screenCssGzip: SCREEN_GZIP },
  ])
    expect(evaluateBundle(build(sizes), SPLIT).problems, JSON.stringify(sizes)).toEqual([
      SCREEN_OVER,
    ]);
});

test("the deferred shell: at its limit it passes, one byte over raw or gzip fails it alone", () => {
  // common.js adds 50 raw / 50 gzip to reveal.js.
  const at = { sharedRaw: SHELL_RAW - 50, sharedGzip: SHELL_GZIP - 50 };
  expect(evaluateBundle(build(at), SPLIT).problems).toEqual([]);
  expect(evaluateBundle(build({ ...at, sharedRaw: at.sharedRaw + 1 }), SPLIT).problems).toEqual([
    SHELL_OVER,
  ]);
  expect(evaluateBundle(build({ ...at, sharedGzip: at.sharedGzip + 1 }), SPLIT).problems).toEqual([
    SHELL_OVER,
  ]);
});

test("every deferred shell root (web-vitals in any layout, the worker registration, the vitals sender, top-level shell modules, the maps adapter, reveal) counts against the deferred shell", () => {
  for (const key of [
    "../../node_modules/.bun/web-vitals@6.2.3/node_modules/web-vitals/dist/web-vitals.js",
    "node_modules/web-vitals/dist/web-vitals.js",
    "/abs/node_modules/web-vitals/dist/web-vitals.js",
    "src/sw/register.ts",
    "src/vitals-report.ts",
    "src/shell/SectionNav.tsx",
    "src/shell/Controls.tsx",
    "src/shell/map-layer.ts",
    "src/adapters/maps/index.ts",
    "src/theme/reveal.ts",
  ]) {
    const report = alone(key, "assets/part.js", [4815, 1642]);
    expect(report.problems, key).toEqual([]);
    expect(report.lines, key).toContain(
      "  assets/part.js: 4815 raw; 1642 gzip; lazy (deferred-shell)",
    );
    expect(alone(key, "assets/part.js", [SHELL_RAW + 1, 10]).problems, key).toEqual([SHELL_OVER]);
  }
});

const NAV = "src/shell/SectionNav.tsx";

/** The rev-10 section nav loaded after first paint: its chunk and the nav CSS it imports (planning#160). */
function navBuild(css: Size) {
  const text = manifest({
    "index.html": {
      file: "assets/index.js",
      isEntry: true,
      css: ["assets/index.css"],
      dynamicImports: [NAV],
    },
    [NAV]: {
      file: "assets/SectionNav.js",
      isDynamicEntry: true,
      css: ["assets/SectionNav.css"],
    },
  });
  const files = [
    asset("assets/index.js", 100, 50),
    asset("assets/index.css", 19_401, 4979),
    asset("assets/SectionNav.js", 572, 372),
    asset("assets/SectionNav.css", css.raw, css.gzip),
  ];
  return evaluateBundle(files, text);
}
/** The map layer and Nearby share the station dataset chunk and one stylesheet, as in the real build. */
function layerBuild(layer: Size) {
  const text = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [SCREEN, LAYER] },
    [SCREEN]: {
      file: "assets/nearby.js",
      isDynamicEntry: true,
      imports: ["_dataset.js"],
      css: ["assets/button.css"],
    },
    [LAYER]: {
      file: "assets/layer.js",
      isDynamicEntry: true,
      imports: ["_dataset.js"],
      css: ["assets/layer.css", "assets/button.css"],
    },
    "_dataset.js": { file: "assets/dataset.js" },
    // Vite lists a stylesheet two roots share under a key of its own, which no chunk imports.
    "_button.css": { file: "assets/button.css" },
  });
  const files = [
    asset("assets/index.js", 100, 50),
    asset("assets/nearby.js", 1000, 500),
    asset("assets/layer.js", layer.raw, layer.gzip),
    asset("assets/layer.css", 1000, 100),
    asset("assets/dataset.js", 2000, 1000),
    asset("assets/button.css", 600, 300),
  ];
  return evaluateBundle(files, text);
}

async function disk(root: string, chunk: string, text?: string) {
  await mkdir(join(root, ".vite"));
  await writeFile(
    join(root, ".vite", "manifest.json"),
    text ?? manifest({ "index.html": { file: "assets/index.js", isEntry: true } }),
  );
  await writeFile(join(root, "assets", "index.js"), chunk);
}

async function runGate(root: string) {
  const log = console.log;
  const error = console.error;
  const lines: string[] = [];
  const errors: string[] = [];
  console.log = (line: string) => void lines.push(line);
  console.error = (line: string) => void errors.push(line);
  try {
    return { code: await bundleMain([root]), lines, errors };
  } finally {
    console.log = log;
    console.error = error;
  }
}

/** planning#170 (ADR-0029): the budget model v2 acceptance fixtures, with the ADR's numbers written out. */
describe("budget model v2 (planning#170)", () => {
  test("AC1: two screens importing the same 30 KB chunk pass when each closure is within its limit", () => {
    const report = evaluateBundle(
      sharing({ raw: 40_000, gzip: 10_000 }, { raw: 40_000, gzip: 10_000 }),
      SHARING,
      null,
      TWO_SCREENS,
    );
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/both.js: 30000 raw; 9000 gzip; lazy (nearby, route)");
    // Each screen counts the shared chunk in its own closure: 40,000 + 30,000.
    expect(report.lines).toContain(
      "Lazy screen nearby: 70000 bytes raw (limit 120000; 58.3 percent used); 19000 bytes gzip (limit 30000; 63.3 percent used)",
    );
    expect(report.lines).toContain(
      "Lazy screen route: 70000 bytes raw (limit 120000; 58.3 percent used); 19000 bytes gzip (limit 30000; 63.3 percent used)",
    );
  });

  test("AC1: the shared chunk fails the screen whose closure it pushes over, by name; a heavy shared chunk fails both", () => {
    // Nearby's closure is 90,001 + 30,000 = 120,001 raw; Route's stays at 1,000 + 30,000; the total is 121,001.
    const report = evaluateBundle(
      sharing({ raw: 90_001, gzip: 10_000 }, { raw: 1000, gzip: 10_000 }),
      SHARING,
      null,
      TWO_SCREENS,
    );
    expect(report.problems).toEqual([SCREEN_OVER]);
    const heavy = [
      ...sharing({ raw: 1, gzip: 1 }, { raw: 1, gzip: 1 }).slice(0, 3),
      asset("assets/both.js", 100, SCREEN_GZIP),
    ];
    expect(evaluateBundle(heavy, SHARING, null, TWO_SCREENS).problems).toEqual([
      SCREEN_OVER,
      ROUTE_OVER,
    ]);
  });

  test("AC2: the total lazy ceiling counts each lazy file once; at the ceiling passes, one byte over fails", () => {
    // Each screen's closure is its own chunk plus the shared 30,000, under its 120,000; the shared chunk counts once
    // in the total: nearbyRaw + 90,000 + 30,000 is the ceiling.
    const routeRaw = 90_000;
    const nearbyRaw = TOTAL_LAZY_CEILING.raw - routeRaw - 30_000;
    const at = sharing({ raw: nearbyRaw, gzip: 10_000 }, { raw: routeRaw, gzip: 10_000 });
    expect(evaluateBundle(at, SHARING, null, TWO_SCREENS).problems).toEqual([]);
    expect(evaluateBundle(at, SHARING, null, TWO_SCREENS).lines).toContain(
      `Total lazy: ${TOTAL_LAZY_CEILING.raw} bytes raw (ceiling ${TOTAL_LAZY_CEILING.raw}; 100.0 percent used); 29000 bytes gzip (ceiling ${TOTAL_LAZY_CEILING.gzip}; 44.5 percent used)`,
    );
    const overRaw = sharing({ raw: nearbyRaw + 1, gzip: 10_000 }, { raw: routeRaw, gzip: 10_000 });
    expect(evaluateBundle(overRaw, SHARING, null, TWO_SCREENS).problems).toEqual([TOTAL_OVER]);
    // Gzip: 21,000 + 21,000 + 9,000 = 51,000 with each screen at its 30,000; the map layer (1,000 of its 10,600)
    // and the deferred shell's reveal chunk (13,200 of its 14,000) bring the total to the ceiling of 65,200.
    const withShell = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [SCREEN, ROUTE, "src/theme/reveal.ts", LAYER],
      },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, imports: ["_both.js"] },
      [ROUTE]: { file: "assets/route.js", isDynamicEntry: true, imports: ["_both.js"] },
      "_both.js": { file: "assets/both.js" },
      "src/theme/reveal.ts": { file: "assets/reveal.js", isDynamicEntry: true },
      [LAYER]: { file: "assets/layer.js", isDynamicEntry: true },
    });
    const gzipBuild = (reveal: number) => [
      ...sharing({ raw: 1000, gzip: 21_000 }, { raw: 1000, gzip: 21_000 }),
      asset("assets/layer.js", 100, 1000),
      asset("assets/reveal.js", 100, reveal),
    ];
    const revealAt = TOTAL_LAZY_CEILING.gzip - 52_000;
    expect(evaluateBundle(gzipBuild(revealAt), withShell, null, TWO_SCREENS).problems).toEqual([]);
    expect(evaluateBundle(gzipBuild(revealAt + 1), withShell, null, TWO_SCREENS).problems).toEqual([
      TOTAL_OVER,
    ]);
  });

  test("AC3: the rev-10 nav CSS is in the deferred shell bucket, not the first-visit CSS; one byte over fails that bucket alone", () => {
    const report = navBuild({ raw: 4243, gzip: 1270 });
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "  assets/SectionNav.css: 4243 raw; 1270 gzip; lazy (deferred-shell)",
    );
    expect(report.lines).toContain(
      "First-visit CSS: 19401 bytes raw; 4979 bytes gzip (budget 20000 / 6000)",
    );
    expect(navBuild({ raw: 32_000 - 572, gzip: 1270 }).problems).toEqual([]);
    expect(navBuild({ raw: 32_000 - 571, gzip: 1270 }).problems).toEqual([SHELL_OVER]);
    expect(navBuild({ raw: 4243, gzip: 14_000 - 371 }).problems).toEqual([SHELL_OVER]);
  });

  test("a deferred shell root or the map layer whose static closure reaches a src/features/ chunk fails closed, with no listing", () => {
    // A lazily loaded shell part that statically imports a screen would hide the screen in the deferred shell.
    for (const root of [NAV, LAYER]) {
      const leaking = manifest({
        "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [root] },
        [root]: { file: "assets/part.js", isDynamicEntry: true, imports: ["_x.js"] },
        "_x.js": { file: "assets/x.js", imports: [ROUTE] },
        [ROUTE]: { file: "assets/route.js", isDynamicEntry: true },
      });
      const files = [
        asset("assets/index.js", 100, 50),
        asset("assets/part.js", 1, 1),
        asset("assets/x.js", 1, 1),
        asset("assets/route.js", 1, 1),
      ];
      // Even when the feature is a named screen, the shell may not carry it.
      expect(evaluateBundle(files, leaking, null, TWO_SCREENS), root).toEqual({
        lines: [],
        problems: [
          `A deferred shell root statically imports a screen module under src/features/ (ADR-0029): ${ROUTE}`,
        ],
      });
    }
  });
});

/** planning#177 (ADR-0029 amendment 2026-12-13, ADR-0030): the shell's map layer has a bucket of its own. */
describe("map layer bucket (planning#177)", () => {
  test("the map layer counts its full closure, shared chunks included, and the total counts each file once", () => {
    const report = layerBuild({ raw: 10_000, gzip: 4000 });
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/layer.js: 10000 raw; 4000 gzip; lazy (map-layer)");
    expect(report.lines).toContain(
      "  assets/dataset.js: 2000 raw; 1000 gzip; lazy (map-layer, nearby)",
    );
    expect(report.lines).toContain(
      "  assets/button.css: 600 raw; 300 gzip; lazy (map-layer, nearby)",
    );
    // 10,000 + 1,000 + 2,000 + 600; the layer does not count in the deferred shell.
    expect(report.lines).toContain(
      "Map layer: 13600 bytes raw (limit 28400; 47.9 percent used); 5400 bytes gzip (limit 10600; 50.9 percent used)",
    );
    expect(report.lines).toContain(
      "Deferred shell: 0 bytes raw (limit 32000; 0.0 percent used); 0 bytes gzip (limit 14000; 0.0 percent used)",
    );
    expect(report.lines).toContain(
      "Total lazy: 14600 bytes raw (ceiling 196500; 7.4 percent used); 5900 bytes gzip (ceiling 65200; 9.0 percent used)",
    );
  });

  test("at its limit the map layer passes; one byte over, raw or gzip, fails that bucket alone", () => {
    const rest = { raw: 1000 + 2000 + 600, gzip: 100 + 1000 + 300 };
    const at = { raw: MAP_LAYER_LIMIT.raw - rest.raw, gzip: MAP_LAYER_LIMIT.gzip - rest.gzip };
    expect(layerBuild(at).problems).toEqual([]);
    expect(layerBuild({ ...at, raw: at.raw + 1 }).problems).toEqual([LAYER_OVER]);
    expect(layerBuild({ ...at, gzip: at.gzip + 1 }).problems).toEqual([LAYER_OVER]);
  });

  test("a CSS-only key whose file no root lists fails closed, as does an unreached JS key naming a counted file", () => {
    const lonely = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [LAYER] },
      [LAYER]: { file: "assets/layer.js", isDynamicEntry: true },
      "_lonely.css": { file: "assets/lonely.css" },
    });
    const lonelyFiles = [
      asset("assets/index.js", 100, 50),
      asset("assets/layer.js", 1, 1),
      asset("assets/lonely.css", 1, 1),
    ];
    expect(evaluateBundle(lonelyFiles, lonely).problems).toEqual([unclassified("_lonely.css")]);
    const alias = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [LAYER] },
      [LAYER]: { file: "assets/layer.js", isDynamicEntry: true, imports: ["_dataset.js"] },
      "_dataset.js": { file: "assets/dataset.js" },
      // A JS key nothing imports, naming a file the map layer already counts.
      "_alias.js": { file: "assets/dataset.js" },
    });
    const aliasFiles = [
      asset("assets/index.js", 100, 50),
      asset("assets/layer.js", 1, 1),
      asset("assets/dataset.js", 1, 1),
    ];
    expect(evaluateBundle(aliasFiles, alias).problems).toEqual([unclassified("_alias.js")]);
  });
});

describe("a screen counts its full static closure; a chunk two roots reach counts in each", () => {
  test("a deferred shell root's transitive static imports count in the deferred shell", () => {
    const chain = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: ["src/theme/reveal.ts"],
      },
      "src/theme/reveal.ts": { file: "assets/reveal.js", imports: ["_a.js"] },
      "_a.js": { file: "assets/a.js", imports: ["_b.js"] },
      "_b.js": { file: "assets/b.js" },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/reveal.js", 1, 1),
      asset("assets/a.js", 1, 1),
      asset("assets/b.js", 1, SHELL_GZIP),
    ];
    const report = evaluateBundle(files, chain);
    expect(report.lines).toContain("  assets/b.js: 1 raw; 14000 gzip; lazy (deferred-shell)");
    expect(report.problems).toEqual([SHELL_OVER]);
  });

  test("an import cycle among lazy chunks terminates", () => {
    const cycle = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [SCREEN] },
      [SCREEN]: { file: "assets/nearby.js", imports: ["_a.js"] },
      "_a.js": { file: "assets/a.js", imports: ["_b.js"] },
      "_b.js": { file: "assets/b.js", imports: ["_a.js", SCREEN] },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", 1, 1),
      asset("assets/a.js", 1, 1),
      asset("assets/b.js", 1, 1),
    ];
    expect(evaluateBundle(files, cycle).problems).toEqual([]);
  });

  test("a lazy chunk that lists a first-visit CSS file does not count it against its screen", () => {
    const lists = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        css: ["assets/index.css"],
        dynamicImports: [SCREEN],
      },
      [SCREEN]: { file: "assets/lazy.js", imports: ["index.html"], css: ["assets/index.css"] },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/index.css", 40, 20),
      asset("assets/lazy.js", 1, 1),
    ];
    const report = evaluateBundle(files, lists);
    expect(report.lines).toContain("  assets/index.css: 40 raw; 20 gzip; first-visit");
    expect(lineOf(report.lines, "Lazy screen nearby")).toContain("1 bytes raw");
    expect(lineOf(report.lines, "First-visit CSS")).toContain("40 bytes raw");
  });

  test("a file a screen and a deferred shell root both list counts in both buckets and once in the total", () => {
    const twice = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: ["src/theme/reveal.ts", SCREEN],
      },
      "src/theme/reveal.ts": { file: "assets/reveal.js", css: ["assets/both.css"] },
      [SCREEN]: { file: "assets/lazy.js", css: ["assets/both.css"] },
    });
    const assets = [
      asset("assets/index.js", 100, 50),
      asset("assets/reveal.js", 1, 1),
      asset("assets/lazy.js", 1, 1),
      asset("assets/both.css", 10, 7),
    ];
    const lines = evaluateBundle(assets, twice).lines;
    expect(lines).toContain("  assets/both.css: 10 raw; 7 gzip; lazy (deferred-shell, nearby)");
    expect(lineOf(lines, "Lazy screen nearby")).toContain("nearby: 11 bytes raw");
    expect(lineOf(lines, "Deferred shell")).toContain("shell: 11 bytes raw");
    expect(lineOf(lines, "Total lazy")).toContain("lazy: 12 bytes raw");
  });

  test("a dynamic import inside a static chunk is lazy, not first-visit", () => {
    const nested = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, imports: ["_shared.js"] },
      "_shared.js": { file: "assets/shared.js", dynamicImports: [SCREEN] },
      [SCREEN]: { file: "assets/deep.js", css: ["assets/deep.css"] },
    });
    const assets = [
      asset("assets/index.js", 100, 50),
      asset("assets/shared.js", 100, 50),
      asset("assets/deep.js", 50_000, 9000),
      asset("assets/deep.css", 1000, 100),
    ];
    const report = evaluateBundle(assets, nested);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/deep.js: 50000 raw; 9000 gzip; lazy (nearby)");
    expect(report.lines).toContain(
      "First-visit JS: 200 bytes raw; 100 bytes gzip (budget 250000 / 80000)",
    );
  });
});

/** index.html, one lazy chunk under `key`, with its CSS. */
const withNew = (key: string) =>
  manifest({
    "index.html": {
      file: "assets/index.js",
      isEntry: true,
      dynamicImports: [key, "src/theme/reveal.ts"],
    },
    [key]: { file: "assets/new.js", isDynamicEntry: true, css: ["assets/new.css"] },
    "src/theme/reveal.ts": { file: "assets/reveal.js", isDynamicEntry: true },
  });

describe("fail closed on an unclassified chunk", () => {
  const files = [
    asset("assets/index.js", 100, 50),
    asset("assets/reveal.js", 40, 40),
    asset("assets/new.js", 10, 10),
    asset("assets/new.css", 10, 10),
  ];

  test("a lazy screen the limits do not name fails, whatever its size, with no listing", () => {
    expect(evaluateBundle(files, withNew(ROUTE))).toEqual({
      lines: [],
      problems: [unclassified(ROUTE)],
    });
  });

  test("a chunk is not deferred shell or map layer just because it is lazy or looks like a root", () => {
    for (const key of [
      "lazy.js",
      "src/features/nearby/Nearby.test.tsx",
      "src/features/nearby/Nearby.tsx.map",
      "x/src/features/nearby/Nearby.tsx",
      "src/theme/reveal.tsx",
      "src/theme/reveal.ts.map",
      "x/src/theme/reveal.ts",
      "src/adapters/maps/index.tsx",
      "x/src/adapters/maps/index.ts",
      "src/adapters/maps/index.ts/extra",
      "src/adapters/maps/indexxts",
      "src/theme/revealxts",
      "src/vitals-report.tsx",
      "src/vitals-report.ts.map",
      "x/src/vitals-report.ts",
      "src/vitals.ts",
      "src/vitals-reportxts",
      "node_modules/other/dist/web-vitals.js",
      "node_modules/other-web-vitals/dist/web-vitals.js",
      "xnode_modules/web-vitals/dist/web-vitals.js",
      "node_modules/web-vitals/dist/web-vitals.js.map",
      "node_modules/web-vitals/dist/web-vitals.mjs",
      "node_modules/web-vitals/lib/web-vitals.js",
      "src/_hidden.js",
      "_common.js",
      "x/src/shell/SectionNav.tsx",
      "src/shell/SectionNav.tsx.map",
      "src/shell/SectionNav.test.tsx",
      "src/shell/nav/SectionNav.tsx",
      "src/shell/SectionNav.css",
      "src/shellx/SectionNav.tsx",
      "src/shell/.tsx",
      "src/shell/map/MapLayer.ts",
      "src/shell/map/maplayer.tsx",
      "src/shell/map/MapLayer.tsx.map",
      "src/shell/map/MapLayer.test.tsx",
      "x/src/shell/map/MapLayer.tsx",
    ])
      expect(evaluateBundle(files, withNew(key)).problems, key).toEqual([unclassified(key)]);
  });

  test("a Rollup common chunk no root reaches is unclassified, and chunks only an unclassified chunk reaches are too", () => {
    const orphan = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [SCREEN] },
      [SCREEN]: { file: "assets/nearby.js" },
      "_lonely.js": { file: "assets/lonely.js" },
    });
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", 1, 1),
      asset("assets/lonely.js", 1, 1),
    ];
    expect(evaluateBundle(three, orphan).problems).toEqual([unclassified("_lonely.js")]);
    const chain = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [ROUTE] },
      [ROUTE]: { file: "assets/route.js", imports: ["_private.js"] },
      "_private.js": { file: "assets/private.js" },
    });
    const chainFiles = [
      asset("assets/index.js", 100, 50),
      asset("assets/route.js", 1, 1),
      asset("assets/private.js", 1, 1),
    ];
    expect(evaluateBundle(chainFiles, chain).problems).toEqual([
      unclassified(ROUTE, "_private.js"),
    ]);
    // Once the screen is named, its private chunk is its own.
    expect(evaluateBundle(chainFiles, chain, null, TWO_SCREENS).problems).toEqual([]);
  });

  test("a classified screen does not hide an unclassified one", () => {
    const mixed = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [SCREEN, "src/features/line/Line.tsx"],
      },
      [SCREEN]: { file: "assets/lazy.js", isDynamicEntry: true },
      "src/features/line/Line.tsx": { file: "assets/line.js", isDynamicEntry: true },
    });
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/lazy.js", 1, 1),
      asset("assets/line.js", 1, 1),
    ];
    expect(evaluateBundle(three, mixed).problems).toEqual([
      unclassified("src/features/line/Line.tsx"),
    ]);
  });

  test("non-code assets in the manifest (fonts) need no class", () => {
    const withFont = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, assets: ["assets/f.woff2"] },
      "src/styles/fonts/f.woff2": { file: "assets/f.woff2", src: "src/styles/fonts/f.woff2" },
    });
    expect(evaluateBundle([asset("assets/index.js", 100, 50)], withFont).problems).toEqual([]);
  });
});

test("a missing, unparsable, entry-less or dangling manifest, or a listed file missing on disk, fails closed with the one fixed message", () => {
  const files = build();
  const dangling = manifest({ "index.html": { file: "assets/gone.js", isEntry: true } });
  const lacking = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, imports: ["_x"] },
  });
  for (const text of [
    null,
    "{garbage",
    "[]",
    manifest({}),
    manifest({ x: { file: "a.js" } }),
    dangling,
    lacking,
  ])
    expect(evaluateBundle(files, text), String(text)).toEqual({
      lines: [],
      problems: [MANIFEST_FAILURE],
    });
  for (const gone of ["assets/shared.css", "assets/index.js"])
    expect(
      evaluateBundle(
        files.filter((a) => a.path !== gone),
        SPLIT,
      ).problems,
      gone,
    ).toEqual([MANIFEST_FAILURE]);
});

test("no artifacts fail with the existing message", () => {
  expect(evaluateBundle([], SPLIT).problems).toEqual(["No production JS/CSS artifacts found"]);
});

test("an emitted JS or CSS file the manifest does not list, worker lookalikes included, fails closed with the stale-manifest message", () => {
  for (const orphan of [
    "assets/orphan.js",
    "assets/orphan.css",
    "sw2.js",
    "service-worker.js",
    "assets/sw.js",
  ])
    expect(evaluateBundle([...build(), asset(orphan, 10, 10)], SPLIT), orphan).toEqual({
      lines: [],
      problems: [MANIFEST_STALE],
    });
});

describe("the classic head script (METRO-105)", () => {
  const HTML_WITH_BOOT = '<head><script src="/theme-boot.js"></script></head>';

  test("theme-boot.js counts as first-visit JS, against its limit, and is not an orphan", () => {
    const nearlyFull = build({ indexJs: [FIRST_VISIT_JS_BUDGET.raw - 900, 400] });
    const report = evaluateBundle([...nearlyFull, asset("theme-boot.js", 400, 250)], SPLIT);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  theme-boot.js: 400 raw; 250 gzip; first-visit");
    expect(
      evaluateBundle([...nearlyFull, asset("theme-boot.js", 401, 250)], SPLIT).problems,
    ).toEqual([JS_OVER]);
  });

  test("the gate fails closed when index.html loads theme-boot.js and the build lacks it", () => {
    expect(evaluateBundle(build(), SPLIT, HTML_WITH_BOOT)).toEqual({
      lines: [],
      problems: [HEAD_SCRIPT_MISSING],
    });
    const withBoot = [...build(), asset("theme-boot.js", 400, 250)];
    expect(evaluateBundle(withBoot, SPLIT, HTML_WITH_BOOT).problems).toEqual([]);
  });
});

describe("the offline shell worker bucket (METRO-106)", () => {
  test("sw.js is labelled worker, is never first-visit or lazy, and prints its own line", () => {
    const base = evaluateBundle(build(), SPLIT);
    const report = evaluateBundle([...build(), asset("sw.js", 3000, 1200)], SPLIT);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  sw.js: 3000 raw; 1200 gzip; worker");
    expect(report.lines.at(-1)).toBe(
      "Worker: 3000 bytes raw (limit 6000; 50.0 percent used); 1200 bytes gzip (limit 2800; 42.9 percent used)",
    );
    expect(
      report.lines.filter((line) => !line.includes("sw.js") && !line.startsWith("Worker")),
    ).toEqual(base.lines);
  });

  test("at the limit passes; over the raw or the gzip limit fails with the worker message alone", () => {
    expect(
      evaluateBundle([...build(), asset("sw.js", WORKER_LIMIT.raw, WORKER_LIMIT.gzip)], SPLIT)
        .problems,
    ).toEqual([]);
    for (const [raw, gzip] of [
      [WORKER_LIMIT.raw + 1, 10],
      [10, WORKER_LIMIT.gzip + 1],
    ] as const)
      expect(evaluateBundle([...build(), asset("sw.js", raw, gzip)], SPLIT).problems).toEqual([
        WORKER_OVER,
      ]);
  });

  test("a registered worker that the build lacks fails closed; a present or an unregistered one passes", () => {
    expect(evaluateBundle(build(), SPLIT, null, LAZY_MODEL, true)).toEqual({
      lines: [],
      problems: [WORKER_MISSING],
    });
    expect(
      evaluateBundle([...build(), asset("sw.js", 10, 10)], SPLIT, null, LAZY_MODEL, true).problems,
    ).toEqual([]);
    expect(evaluateBundle(build(), SPLIT, null, LAZY_MODEL, false).problems).toEqual([]);
  });
});

describe("bundleMain reads the build from disk", () => {
  test("exit 0 within budget, 1 over", () =>
    fixture(async (root) => {
      await disk(root, "console.log(1);\n");
      const ok = await runGate(root);
      expect(ok.code).toBe(0);
      expect(ok.lines.at(-1)).toMatch(/^Total lazy: \d+ bytes raw/u);
      // Highly compressible, so only raw is exceeded.
      await writeFile(join(root, "assets", "index.js"), "x".repeat(FIRST_VISIT_JS_BUDGET.raw + 1));
      const over = await runGate(root);
      expect(over.code).toBe(1);
      expect(over.errors).toEqual([JS_OVER]);
    }));

  test("a missing manifest file fails closed", () =>
    fixture(async (root) => {
      await writeFile(join(root, "assets", "index.js"), "console.log(1);\n");
      const result = await runGate(root);
      expect(result.code).toBe(1);
      expect(result.errors).toEqual([MANIFEST_FAILURE]);
    }));

  test("METRO-105 a head script index.html loads but the build lacks exits 1; once built it exits 0", () =>
    fixture(async (root) => {
      await disk(root, "console.log(1);\n");
      await writeFile(
        join(root, "index.html"),
        '<head><script src="/theme-boot.js"></script></head>',
      );
      const missing = await runGate(root);
      expect(missing.code).toBe(1);
      expect(missing.errors).toEqual([HEAD_SCRIPT_MISSING]);
      await writeFile(join(root, "theme-boot.js"), "void 0;\n");
      expect((await runGate(root)).code).toBe(0);
    }));

  test("METRO-106 a chunk that registers /sw.js with no sw.js on disk exits 1; with sw.js built it exits 0 and prints the worker line", () =>
    fixture(async (root) => {
      await disk(root, 'navigator.serviceWorker.register(`/sw.js`,{scope:"/"});\n');
      const missing = await runGate(root);
      expect(missing.code).toBe(1);
      expect(missing.errors).toEqual([WORKER_MISSING]);
      await writeFile(join(root, "sw.js"), "self.addEventListener('fetch',()=>{});\n");
      const built = await runGate(root);
      expect(built.code).toBe(0);
      expect(built.lines.at(-1)).toMatch(/^Worker: \d+ bytes raw \(limit 6000;/u);
    }));

  test("METRO-106 the registration module in the manifest means a worker is expected, however the call is written", () =>
    fixture(async (root) => {
      await disk(
        root,
        "const u = ['/sw', '.js'].join(''); navigator.serviceWorker.register(u);",
        manifest({
          "index.html": { file: "assets/index.js", isEntry: true },
          "src/sw/register.ts": { file: "assets/register.js", isDynamicEntry: true },
        }),
      );
      const result = await runGate(root);
      expect(result.code).toBe(1);
      expect(result.errors).toEqual([WORKER_MISSING]);
    }));

  test("METRO-106 a chunk that only mentions /sw.js (text, a different call) does not count as registering", () =>
    fixture(async (root) => {
      await disk(root, 'console.log("fetch /sw.js yourself"); foo.register(1,"/sw.js");\n');
      expect((await runGate(root)).code).toBe(0);
    }));
});
