import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

import {
  FIRST_VISIT_CSS_BUDGET,
  FIRST_VISIT_JS_BUDGET,
  FIRST_VISIT_PRELOAD_LIMIT,
  HOME_PRELOAD_LIMIT,
  htmlPreloads,
  HEAD_SCRIPT_MISSING,
  PRELOAD_MISSING,
  PRELOAD_OUTSIDE,
  LAZY_MODEL,
  PER_SCREEN_LIMIT,
  MANIFEST_FAILURE,
  MAP_LAYER_LIMIT,
  PALETTE_LIMIT,
  MANIFEST_STALE,
  NOT_FOUND_MISSING,
  NOT_FOUND_PAGE_MISSING,
  NOT_FOUND_PAGE_LIMIT,
  notFoundFiles,
  DEFERRED_SHELL_LIMIT,
  TOTAL_LAZY_CEILING,
  WORKER_LIMIT,
  WORKER_MISSING,
  bundleMain,
  CUT_BYTES_FIRST,
  collectAssets,
  evaluateBundle,
  firstVisitFiles,
  parseManifest,
  type Asset,
  type LazyModel,
} from "./bundle-budget.ts";

const sunk: string[] = [];
const asset = (path: string, raw: number, gzip: number): Asset => ({ path, raw, gzip });
const TABLE_KEY = "src/routes.tsx";
/**
 * Vite's manifest text. Unless the fixture names its own route table, one is added that loads every `src/features/`
 * key except `unrouted`, as the app's table loads its screens (planning#207): those keys are the screens.
 */
const manifest = (value: unknown, unrouted: readonly string[] = []) => {
  if (typeof value !== "object" || value === null || TABLE_KEY in value)
    return JSON.stringify(value);
  const screens = Object.keys(value).filter(
    (key) => key.startsWith("src/features/") && !unrouted.includes(key),
  );
  return JSON.stringify(
    screens.length === 0
      ? value
      : {
          ...value,
          [TABLE_KEY]: { file: "assets/routes.js", isDynamicEntry: true, dynamicImports: screens },
        },
  );
};
const SCREEN = "src/features/nearby/Nearby.tsx";
const SCREEN_GZIP = PER_SCREEN_LIMIT.gzip;
const SCREEN_RAW = PER_SCREEN_LIMIT.raw;
const SHELL_GZIP = DEFERRED_SHELL_LIMIT.gzip;
const SHELL_RAW = DEFERRED_SHELL_LIMIT.raw;
const ROUTE = "src/features/route/Route.tsx";
const PALETTE = "src/shell/palette/CommandPalette.tsx";
/** Nearby and a second screen, to test what two screens share: every `src/features/` dynamic entry is a screen. */
const TWO_SCREENS: LazyModel = LAZY_MODEL;
const JS_OVER = `Bundle budget exceeded for the first visit JS: ${FIRST_VISIT_JS_BUDGET.raw} raw / ${FIRST_VISIT_JS_BUDGET.gzip} gzip bytes`;
const CSS_OVER = `Bundle budget exceeded for the first visit CSS: ${FIRST_VISIT_CSS_BUDGET.raw} raw / ${FIRST_VISIT_CSS_BUDGET.gzip} gzip bytes`;
const SCREEN_OVER = `Lazy screen limit exceeded for nearby/Nearby: ${SCREEN_RAW} raw / ${SCREEN_GZIP} gzip bytes`;
const ROUTE_OVER = `Lazy screen limit exceeded for route/Route: ${SCREEN_RAW} raw / ${SCREEN_GZIP} gzip bytes`;
const SHELL_OVER = `Deferred shell limit exceeded: ${SHELL_RAW} raw / ${SHELL_GZIP} gzip bytes`;
const TOTAL_OVER = `Total lazy ceiling exceeded: ${TOTAL_LAZY_CEILING.raw} raw / ${TOTAL_LAZY_CEILING.gzip} gzip bytes`;
const unclassified = (...keys: string[]) =>
  `Unclassified lazy chunk, not reached from a screen the route table loads, the route table or a deferred shell root (ADR-0029): ${keys.join(", ")}`;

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
  // Outside the repository: editors and their extensions scan the workspace (planning#228).
  const root = await mkdtemp(join(tmpdir(), "metro-bundle-"));
  try {
    await mkdir(join(root, "assets"));
    // planning#324: every build has its 404 page; a test that needs it missing removes it.
    await writeFile(join(root, "404.html"), "<!doctype html><title>Page not found</title>");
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

/** The SHARING screens, the map layer, the palette and the reveal chunk at chosen sizes (planning#170 AC2). */
const rawBuild = (reveal: number) => [
  ...sharing({ raw: 68_600, gzip: 10_000 }, { raw: 68_600, gzip: 10_000 }),
  asset("assets/layer.js", 32_000, 1000),
  asset("assets/palette.js", 28_000, 1000),
  asset("assets/reveal.js", reveal, 100),
];

const gzipBuild = (reveal: number) => [
  ...sharing({ raw: 1000, gzip: 25_000 }, { raw: 1000, gzip: 25_000 }),
  asset("assets/layer.js", 100, 12_000),
  asset("assets/palette.js", 100, 11_000),
  asset("assets/reveal.js", 100, reveal),
];

/** planning#170 (ADR-0029): the budget model v2 acceptance fixtures, with the ADR's numbers written out. */
describe("budget model v2 (planning#170)", () => {
  const NAV = "src/shell/SectionNav.tsx";

  test("AC1: two screens importing the same 30 KB chunk pass when each closure is within its limit", () => {
    const report = evaluateBundle(
      sharing({ raw: 40_000, gzip: 10_000 }, { raw: 40_000, gzip: 10_000 }),
      SHARING,
      null,
      TWO_SCREENS,
    );
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "  assets/both.js: 30000 raw; 9000 gzip; lazy (nearby/Nearby, route/Route)",
    );
    // Each screen counts the shared chunk in its own closure: 40,000 + 30,000.
    expect(report.lines).toContain(
      "Lazy screen nearby/Nearby: 70000 bytes raw (limit 98600; 71.0 percent used); 19000 bytes gzip (limit 34000; 55.9 percent used)",
    );
    expect(report.lines).toContain(
      "Lazy screen route/Route: 70000 bytes raw (limit 98600; 71.0 percent used); 19000 bytes gzip (limit 34000; 55.9 percent used)",
    );
  });

  test("AC1: the shared chunk fails the screen whose closure it pushes over, by name", () => {
    // Nearby's closure is 68,601 + 30,000 = 98,601 raw; Route's stays at 1,000 + 30,000; the total is 99,601.
    const report = evaluateBundle(
      sharing({ raw: 68_601, gzip: 10_000 }, { raw: 1000, gzip: 10_000 }),
      SHARING,
      null,
      TWO_SCREENS,
    );
    expect(report.problems).toEqual([
      "Lazy screen limit exceeded for nearby/Nearby: 98600 raw / 34000 gzip bytes",
    ]);
  });

  test("AC2: the total lazy ceiling counts each lazy file once; at the ceiling passes, one byte over fails", () => {
    const withShell = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [
          SCREEN,
          ROUTE,
          "src/theme/reveal.ts",
          "src/shell/map/MapLayer.tsx",
          PALETTE,
        ],
      },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, imports: ["_both.js"] },
      [ROUTE]: { file: "assets/route.js", isDynamicEntry: true, imports: ["_both.js"] },
      "_both.js": { file: "assets/both.js" },
      "src/theme/reveal.ts": { file: "assets/reveal.js", isDynamicEntry: true },
      "src/shell/map/MapLayer.tsx": { file: "assets/layer.js", isDynamicEntry: true },
      [PALETTE]: { file: "assets/palette.js", isDynamicEntry: true },
    });
    // Raw: each screen's closure is its own 68,600 plus the shared 30,000, at the per-screen limit; the shared chunk
    // counts once in the total, so 68,600 + 68,600 + 30,000, the map layer's 32,000, the palette's 28,000 and the
    // deferred shell's reveal chunk (40,300 of its 41,600) are the ceiling of 267,500 (ADR-0035).
    const rawAt = TOTAL_LAZY_CEILING.raw - 227_200;
    expect(rawAt).toBe(40_300);
    expect(evaluateBundle(rawBuild(rawAt), withShell, null, TWO_SCREENS).problems).toEqual([]);
    expect(lineOf(evaluateBundle(rawBuild(rawAt), withShell).lines, "Total lazy")).toBe(
      `Total lazy: ${TOTAL_LAZY_CEILING.raw} bytes raw (ceiling ${TOTAL_LAZY_CEILING.raw}; 100.0 percent used); 31100 bytes gzip (ceiling ${TOTAL_LAZY_CEILING.gzip}; 32.4 percent used)`,
    );
    expect(evaluateBundle(rawBuild(rawAt + 1), withShell, null, TWO_SCREENS).problems).toEqual([
      TOTAL_OVER,
    ]);
    // Gzip: 25,000 + 25,000 + 9,000 = 59,000 with each screen at its 34,000; the map layer (12,000 of its 12,600), the
    // palette (11,000 of its 11,300) and the reveal chunk (14,100 of its 18,000) bring the total to the ceiling of 96,100.
    const revealAt = TOTAL_LAZY_CEILING.gzip - 82_000;
    expect(revealAt).toBe(14_100);
    expect(evaluateBundle(gzipBuild(revealAt), withShell, null, TWO_SCREENS).problems).toEqual([]);
    expect(evaluateBundle(gzipBuild(revealAt + 1), withShell, null, TWO_SCREENS).problems).toEqual([
      TOTAL_OVER,
    ]);
  });

  /** The rev-10 section nav loaded after first paint: its chunk and the nav CSS it imports (planning#160). */
  const navBuild = (css: Size) => {
    const text = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        css: ["assets/index.css"],
        dynamicImports: [NAV],
      },
      [NAV]: { file: "assets/SectionNav.js", isDynamicEntry: true, css: ["assets/SectionNav.css"] },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/index.css", 19_401, 4979),
      asset("assets/SectionNav.js", 572, 372),
      asset("assets/SectionNav.css", css.raw, css.gzip),
    ];
    return evaluateBundle(files, text);
  };

  test("AC3: the rev-10 nav CSS is in the deferred shell bucket, not the first-visit CSS", () => {
    const report = navBuild({ raw: 4243, gzip: 1270 });
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "  assets/SectionNav.css: 4243 raw; 1270 gzip; lazy (deferred-shell)",
    );
    expect(report.lines).toContain(
      "First-visit CSS: 19401 bytes raw; 4979 bytes gzip (budget 20000 / 6000)",
    );
    expect(report.lines).toContain(
      "Deferred shell: 4815 bytes raw (limit 41600; 11.6 percent used); 1642 bytes gzip (limit 18000; 9.1 percent used)",
    );
  });

  test("AC3: nav CSS that takes the deferred shell one byte over its limit fails that bucket alone", () => {
    expect(navBuild({ raw: SHELL_RAW - 572, gzip: 1270 }).problems).toEqual([]);
    expect(navBuild({ raw: SHELL_RAW - 571, gzip: 1270 }).problems).toEqual([SHELL_OVER]);
    expect(navBuild({ raw: 4243, gzip: SHELL_GZIP - 371 }).problems).toEqual([SHELL_OVER]);
  });

  test("a deferred shell root whose static closure reaches a src/features/ chunk fails closed, with no listing", () => {
    // A lazily loaded shell part that statically imports a screen would hide the screen in the deferred shell.
    const leaking = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [NAV] },
      [NAV]: { file: "assets/SectionNav.js", isDynamicEntry: true, imports: ["_x.js"] },
      "_x.js": { file: "assets/x.js", imports: [ROUTE] },
      [ROUTE]: { file: "assets/route.js", isDynamicEntry: true },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/SectionNav.js", 1, 1),
      asset("assets/x.js", 1, 1),
      asset("assets/route.js", 1, 1),
    ];
    const expected = {
      lines: [],
      problems: [
        `A deferred shell root statically imports a screen module under src/features/ (ADR-0029): ${ROUTE}`,
      ],
    };
    expect(evaluateBundle(files, leaking)).toEqual(expected);
    // Even when the feature is a named screen, the shell may not carry it.
    expect(evaluateBundle(files, leaking, null, TWO_SCREENS)).toEqual(expected);
  });
});

/** planning#177 (ADR-0029 amendment 2026-12-13, ADR-0030): the shell's map layer has a bucket of its own. */
describe("map layer bucket (planning#177)", () => {
  const LAYER = "src/shell/map/MapLayer.tsx";
  const LAYER_OVER = `Map layer limit exceeded: ${MAP_LAYER_LIMIT.raw} raw / ${MAP_LAYER_LIMIT.gzip} gzip bytes`;
  /** The map layer and Nearby share the station dataset chunk and one stylesheet, as in the real build. */
  const layerBuild = (layer: Size) => {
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
  };

  test("the map layer counts its full closure, shared chunks included, and the total counts each file once", () => {
    const report = layerBuild({ raw: 10_000, gzip: 4000 });
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/layer.js: 10000 raw; 4000 gzip; lazy (map-layer)");
    expect(report.lines).toContain(
      "  assets/dataset.js: 2000 raw; 1000 gzip; lazy (map-layer, nearby/Nearby)",
    );
    expect(report.lines).toContain(
      "  assets/button.css: 600 raw; 300 gzip; lazy (map-layer, nearby/Nearby)",
    );
    // 10,000 + 1,000 + 2,000 + 600; the layer does not count in the deferred shell.
    expect(report.lines).toContain(
      "Map layer: 13600 bytes raw (limit 32800; 41.5 percent used); 5400 bytes gzip (limit 12600; 42.9 percent used)",
    );
    expect(report.lines).toContain(
      "Deferred shell: 0 bytes raw (limit 41600; 0.0 percent used); 0 bytes gzip (limit 18000; 0.0 percent used)",
    );
    expect(report.lines).toContain(
      "Total lazy: 14600 bytes raw (ceiling 267500; 5.5 percent used); 5900 bytes gzip (ceiling 96100; 6.1 percent used)",
    );
  });

  test("at its limit the map layer passes; one byte over, raw or gzip, fails that bucket alone", () => {
    const rest = { raw: 1000 + 2000 + 600, gzip: 100 + 1000 + 300 };
    const at = { raw: MAP_LAYER_LIMIT.raw - rest.raw, gzip: MAP_LAYER_LIMIT.gzip - rest.gzip };
    expect(layerBuild(at).problems).toEqual([]);
    expect(layerBuild({ ...at, raw: at.raw + 1 }).problems).toEqual([LAYER_OVER]);
    expect(layerBuild({ ...at, gzip: at.gzip + 1 }).problems).toEqual([LAYER_OVER]);
  });

  test("a CSS-only key whose file a root lists is classified; one no root lists still fails closed", () => {
    // Listed: Nearby and the map layer both list `assets/button.css`, so its own `_button.css` key passes.
    expect(layerBuild({ raw: 1, gzip: 1 }).problems).toEqual([]);
    // Not listed: nothing counts `assets/lonely.css`, so its key is unclassified.
    const text = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [LAYER] },
      [LAYER]: { file: "assets/layer.js", isDynamicEntry: true },
      "_lonely.css": { file: "assets/lonely.css" },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/layer.js", 1, 1),
      asset("assets/lonely.css", 1, 1),
    ];
    expect(evaluateBundle(files, text).problems).toEqual([unclassified("_lonely.css")]);
  });

  test("an unreached key that is not CSS-only fails closed even when a root already counts its file", () => {
    const text = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [LAYER] },
      [LAYER]: { file: "assets/layer.js", isDynamicEntry: true, imports: ["_dataset.js"] },
      "_dataset.js": { file: "assets/dataset.js" },
      // A JS key nothing imports, naming a file the map layer already counts.
      "_alias.js": { file: "assets/dataset.js" },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/layer.js", 1, 1),
      asset("assets/dataset.js", 1, 1),
    ];
    expect(evaluateBundle(files, text).problems).toEqual([unclassified("_alias.js")]);
  });

  test("lookalike keys of the map layer root fail closed", () => {
    for (const key of [
      "src/shell/map/MapLayer.ts",
      "src/shell/map/maplayer.tsx",
      "src/shell/map/MapLayer.tsx.map",
      "src/shell/map/MapLayer.test.tsx",
      "x/src/shell/map/MapLayer.tsx",
    ]) {
      const text = manifest({
        "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [key] },
        [key]: { file: "assets/layer.js", isDynamicEntry: true },
      });
      const files = [asset("assets/index.js", 100, 50), asset("assets/layer.js", 1, 1)];
      expect(evaluateBundle(files, text).problems, key).toEqual([unclassified(key)]);
    }
  });

  test("a map layer whose static closure reaches a src/features/ chunk fails closed, as a deferred shell root does", () => {
    const leaking = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [LAYER] },
      [LAYER]: { file: "assets/layer.js", isDynamicEntry: true, imports: [SCREEN] },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/layer.js", 1, 1),
      asset("assets/nearby.js", 1, 1),
    ];
    expect(evaluateBundle(files, leaking)).toEqual({
      lines: [],
      problems: [
        `A deferred shell root statically imports a screen module under src/features/ (ADR-0029): ${SCREEN}`,
      ],
    });
  });
});

/** planning#195 (ADR-0029 amendment 2026-12-14, ADR-0034): the command palette's trigger and dialog have a bucket of their own. */
describe("palette bucket (planning#195)", () => {
  const DIALOG = "src/shell/palette/CommandPalette.tsx";
  const TRIGGER = "src/shell/palette/PaletteTrigger.tsx";
  const PALETTE_OVER = `Palette limit exceeded: ${PALETTE_LIMIT.raw} raw / ${PALETTE_LIMIT.gzip} gzip bytes`;
  /** The trigger and the dialog share the palette copy chunk; the dialog shares the station dataset with Nearby. */
  const paletteBuild = (dialog: Size) => {
    const text = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [SCREEN, TRIGGER, DIALOG],
      },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, imports: ["_dataset.js"] },
      [TRIGGER]: {
        file: "assets/trigger.js",
        isDynamicEntry: true,
        imports: ["_copy.js"],
        css: ["assets/trigger.css"],
      },
      [DIALOG]: {
        file: "assets/palette.js",
        isDynamicEntry: true,
        imports: ["_copy.js", "_dataset.js"],
        css: ["assets/palette.css"],
      },
      "_copy.js": { file: "assets/copy.js" },
      "_dataset.js": { file: "assets/dataset.js" },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", 1000, 500),
      asset("assets/trigger.js", 1000, 500),
      asset("assets/trigger.css", 1000, 300),
      asset("assets/palette.js", dialog.raw, dialog.gzip),
      asset("assets/palette.css", 2000, 600),
      asset("assets/copy.js", 400, 200),
      asset("assets/dataset.js", 2000, 1000),
    ];
    return evaluateBundle(files, text);
  };

  test("the palette counts both roots' closures, shared chunks included, outside the deferred shell; the total counts each file once", () => {
    const report = paletteBuild({ raw: 5000, gzip: 2000 });
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/palette.js: 5000 raw; 2000 gzip; lazy (palette)");
    expect(report.lines).toContain("  assets/trigger.css: 1000 raw; 300 gzip; lazy (palette)");
    expect(report.lines).toContain("  assets/copy.js: 400 raw; 200 gzip; lazy (palette)");
    expect(report.lines).toContain(
      "  assets/dataset.js: 2000 raw; 1000 gzip; lazy (nearby/Nearby, palette)",
    );
    // 1,000 + 1,000 + 5,000 + 2,000 + 400 + 2,000; nothing counts in the deferred shell.
    expect(report.lines).toContain(
      `Palette: 11400 bytes raw (limit ${PALETTE_LIMIT.raw}; ${((11_400 * 100) / PALETTE_LIMIT.raw).toFixed(1)} percent used); 4600 bytes gzip (limit ${PALETTE_LIMIT.gzip}; ${((4600 * 100) / PALETTE_LIMIT.gzip).toFixed(1)} percent used)`,
    );
    expect(report.lines).toContain(
      "Deferred shell: 0 bytes raw (limit 41600; 0.0 percent used); 0 bytes gzip (limit 18000; 0.0 percent used)",
    );
    expect(report.lines.find((line) => line.startsWith("Total lazy: "))).toMatch(
      /^Total lazy: 12400 bytes raw .*; 5100 bytes gzip /u,
    );
  });

  test("at its limit the palette passes; one byte over, raw or gzip, fails that bucket alone", () => {
    const rest = { raw: 1000 + 1000 + 2000 + 400 + 2000, gzip: 500 + 300 + 600 + 200 + 1000 };
    const at = { raw: PALETTE_LIMIT.raw - rest.raw, gzip: PALETTE_LIMIT.gzip - rest.gzip };
    expect(paletteBuild(at).problems).toEqual([]);
    expect(paletteBuild({ ...at, raw: at.raw + 1 }).problems).toEqual([PALETTE_OVER]);
    expect(paletteBuild({ ...at, gzip: at.gzip + 1 }).problems).toEqual([PALETTE_OVER]);
  });

  test("planning#307 the lazy palette launcher counts in the palette bucket, not as an unclassified chunk", () => {
    const LAUNCHER = "src/shell/palette/PaletteLauncher.tsx";
    const text = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [LAUNCHER] },
      [LAUNCHER]: { file: "assets/launcher.js", isDynamicEntry: true },
    });
    const files = [asset("assets/index.js", 100, 50), asset("assets/launcher.js", 2000, 900)];
    const report = evaluateBundle(files, text);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/launcher.js: 2000 raw; 900 gzip; lazy (palette)");
  });

  test("lookalike keys of the palette roots fail closed", () => {
    for (const key of [
      "src/shell/palette/CommandPalette.ts",
      "src/shell/palette/commandpalette.tsx",
      "src/shell/palette/CommandPalette.test.tsx",
      "src/shell/palette/PaletteTrigger.tsx.map",
      "src/shell/palette/PaletteLauncher.ts",
      "src/shell/palette/palette-model.ts",
      "x/src/shell/palette/PaletteTrigger.tsx",
    ]) {
      const text = manifest({
        "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [key] },
        [key]: { file: "assets/palette.js", isDynamicEntry: true },
      });
      const files = [asset("assets/index.js", 100, 50), asset("assets/palette.js", 1, 1)];
      expect(evaluateBundle(files, text).problems, key).toEqual([unclassified(key)]);
    }
  });

  test("a palette root whose static closure reaches a src/features/ chunk fails closed, as a deferred shell root does", () => {
    const leaking = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [DIALOG] },
      [DIALOG]: { file: "assets/palette.js", isDynamicEntry: true, imports: [SCREEN] },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/palette.js", 1, 1),
      asset("assets/nearby.js", 1, 1),
    ];
    expect(evaluateBundle(files, leaking)).toEqual({
      lines: [],
      problems: [
        `A deferred shell root statically imports a screen module under src/features/ (ADR-0029): ${SCREEN}`,
      ],
    });
  });
});

test("the limits are pinned (ADR-0035): first-visit JS 250000 / 80000, CSS 20000 / 6000 and preload 6200 / 3000 (kept), each screen 98600 / 34000, deferred shell 41600 / 18000, map layer 32800 / 12600, palette 28000 / 11300, total lazy 267500 / 96100", () => {
  expect(FIRST_VISIT_JS_BUDGET).toEqual({ raw: 250_000, gzip: 80_000 });
  expect(FIRST_VISIT_CSS_BUDGET).toEqual({ raw: 20_000, gzip: 6_000 });
  expect(PER_SCREEN_LIMIT).toEqual({ raw: 98_600, gzip: 34_000 });
  expect(FIRST_VISIT_PRELOAD_LIMIT).toEqual({ raw: 6_200, gzip: 3_000 });
  // planning#244 (ADR-0036): measured 79,764 / 26,727 plus 15 percent, rounded up to the next hundred.
  expect(HOME_PRELOAD_LIMIT).toEqual({ raw: 91_800, gzip: 30_800 });
  expect(DEFERRED_SHELL_LIMIT).toEqual({ raw: 41_600, gzip: 18_000 });
  expect(MAP_LAYER_LIMIT).toEqual({ raw: 32_800, gzip: 12_600 });
  expect(TOTAL_LAZY_CEILING).toEqual({ raw: 267_500, gzip: 96_100 });
  expect(PALETTE_LIMIT).toEqual({ raw: 28_000, gzip: 11_300 });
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
    dynamicImports: [],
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

test("firstVisitFiles is the entry, its static closure and their CSS, each file once", () => {
  const files = firstVisitFiles(parseManifest(SPLIT) ?? new Map());
  expect(files).toEqual(
    new Set(["assets/index.css", "assets/index.js", "assets/shared.css", "assets/shared.js"]),
  );
});

test("firstVisitFiles follows transitive imports, counts a shared chunk once and survives a cycle", () => {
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
});

test("firstVisitFiles is null without an index.html entry or with an import the manifest lacks", () => {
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
    "  assets/lazy.js: 2000 raw; 100 gzip; lazy (nearby/Nearby)",
    "  assets/index.js: 1000 raw; 400 gzip; first-visit",
    "  assets/shared.js: 500 raw; 200 gzip; first-visit",
    "  assets/common.js: 50 raw; 50 gzip; lazy (deferred-shell, nearby/Nearby)",
    "  assets/reveal.js: 40 raw; 40 gzip; lazy (deferred-shell)",
    "  assets/lazy.css: 30 raw; 30 gzip; lazy (nearby/Nearby)",
    "  assets/shared.css: 20 raw; 20 gzip; first-visit",
    "  assets/index.css: 10 raw; 10 gzip; first-visit",
    "First-visit JS: 1500 bytes raw; 600 bytes gzip (budget 250000 / 80000)",
    "First-visit CSS: 30 bytes raw; 30 bytes gzip (budget 20000 / 6000)",
    "First-visit preload: 0 bytes raw (limit 6200; 0.0 percent used); 0 bytes gzip (limit 3000; 0.0 percent used)",
    "Home screen preload: 0 bytes raw (limit 91800; 0.0 percent used); 0 bytes gzip (limit 30800; 0.0 percent used)",
    "Lazy screen nearby/Nearby: 2080 bytes raw (limit 98600; 2.1 percent used); 180 bytes gzip (limit 34000; 0.5 percent used)",
    "Deferred shell: 90 bytes raw (limit 41600; 0.2 percent used); 90 bytes gzip (limit 18000; 0.5 percent used)",
    "Map layer: 0 bytes raw (limit 32800; 0.0 percent used); 0 bytes gzip (limit 12600; 0.0 percent used)",
    `Palette: 0 bytes raw (limit ${PALETTE_LIMIT.raw}; 0.0 percent used); 0 bytes gzip (limit ${PALETTE_LIMIT.gzip}; 0.0 percent used)`,
    "Total lazy: 2120 bytes raw (ceiling 267500; 0.8 percent used); 220 bytes gzip (ceiling 96100; 0.2 percent used)",
  ]);
});

test("the listing order is deterministic whatever order the files arrive in", () => {
  const forward = evaluateBundle(build(), SPLIT).lines;
  const rotated = evaluateBundle([...build().slice(3), ...build().slice(0, 3)], SPLIT).lines;
  expect(rotated).toEqual(forward);
  // Equal sizes fall back to the path.
  const one = manifest({
    "index.html": { file: "assets/b.js", isEntry: true, dynamicImports: [SCREEN] },
    [SCREEN]: { file: "assets/a.js", isDynamicEntry: true },
  });
  const tie = [asset("assets/b.js", 5, 5), asset("assets/a.js", 5, 5)];
  expect(evaluateBundle(tie, one).lines.slice(1, 3)).toEqual([
    "  assets/a.js: 5 raw; 5 gzip; lazy (nearby/Nearby)",
    "  assets/b.js: 5 raw; 5 gzip; first-visit",
  ]);
});

describe("first-visit JS limit", () => {
  test("over the raw limit fails with the JS message alone", () => {
    const report = evaluateBundle(build({ indexJs: [FIRST_VISIT_JS_BUDGET.raw, 400] }), SPLIT);
    expect(report.problems).toEqual([JS_OVER]);
  });

  test("over the gzip limit fails on its own", () => {
    const report = evaluateBundle(build({ indexJs: [1000, FIRST_VISIT_JS_BUDGET.gzip] }), SPLIT);
    expect(report.problems).toEqual([JS_OVER]);
  });

  test("exactly at both limits passes", () => {
    // index.js 1000 + shared.js 500 are the other JS bytes: fill the entry up to the limit.
    const raw = FIRST_VISIT_JS_BUDGET.raw - 500;
    const gzip = FIRST_VISIT_JS_BUDGET.gzip - 200;
    expect(evaluateBundle(build({ indexJs: [raw, gzip] }), SPLIT).problems).toEqual([]);
    expect(evaluateBundle(build({ indexJs: [raw + 1, gzip] }), SPLIT).problems).toEqual([JS_OVER]);
    expect(evaluateBundle(build({ indexJs: [raw, gzip + 1] }), SPLIT).problems).toEqual([JS_OVER]);
  });

  test("CSS bytes never count against it, and JS bytes never count against the CSS limit", () => {
    const cssHeavy = build({ indexCss: [FIRST_VISIT_CSS_BUDGET.raw - 20, 100] });
    expect(evaluateBundle(cssHeavy, SPLIT).problems).toEqual([]);
    const jsHeavy = build({ indexJs: [FIRST_VISIT_JS_BUDGET.raw - 500, 400] });
    expect(evaluateBundle(jsHeavy, SPLIT).problems).toEqual([]);
  });
});

describe("first-visit CSS limit", () => {
  test("over the raw limit fails with the CSS message alone", () => {
    const report = evaluateBundle(build({ indexCss: [FIRST_VISIT_CSS_BUDGET.raw, 10] }), SPLIT);
    expect(report.problems).toEqual([CSS_OVER]);
  });

  test("over the gzip limit fails on its own", () => {
    const report = evaluateBundle(build({ indexCss: [10, FIRST_VISIT_CSS_BUDGET.gzip] }), SPLIT);
    expect(report.problems).toEqual([CSS_OVER]);
  });

  test("exactly at both limits passes, one byte over either fails", () => {
    // shared.css adds 20 raw / 20 gzip to the first-visit CSS.
    const raw = FIRST_VISIT_CSS_BUDGET.raw - 20;
    const gzip = FIRST_VISIT_CSS_BUDGET.gzip - 20;
    expect(evaluateBundle(build({ indexCss: [raw, gzip] }), SPLIT).problems).toEqual([]);
    expect(evaluateBundle(build({ indexCss: [raw + 1, gzip] }), SPLIT).problems).toEqual([
      CSS_OVER,
    ]);
    expect(evaluateBundle(build({ indexCss: [raw, gzip + 1] }), SPLIT).problems).toEqual([
      CSS_OVER,
    ]);
  });

  test("the CSS of a lazy chunk is not in the first-visit CSS", () => {
    const lines = evaluateBundle(build({ screenCssGzip: 5000 }), SPLIT).lines;
    expect(lines).toContain("  assets/lazy.css: 30 raw; 5000 gzip; lazy (nearby/Nearby)");
    expect(lineOf(lines, "First-visit CSS")).toContain("30 bytes raw");
  });
});

describe("per-screen limit", () => {
  // lazy.js, lazy.css and the common.js it imports make the screen's closure: 30 + 50 raw and gzip by default.
  test("a screen over its gzip limit fails with the screen message alone", () => {
    const report = evaluateBundle(build({ screenJsGzip: SCREEN_GZIP }), SPLIT);
    expect(report.problems).toEqual([SCREEN_OVER]);
  });

  test("a screen over its raw limit fails with the screen message, whatever its gzip", () => {
    const over = build({ screenJsRaw: SCREEN_RAW });
    expect(evaluateBundle(over, SPLIT).problems).toEqual([SCREEN_OVER]);
    // Far over, it also takes the total lazy ceiling with it.
    const big = build({ screenJsRaw: 900_000 });
    expect(evaluateBundle(big, SPLIT).problems).toEqual([SCREEN_OVER, TOTAL_OVER]);
  });

  test("the screen's CSS counts toward its gzip and raw limits", () => {
    const report = evaluateBundle(build({ screenCssGzip: SCREEN_GZIP }), SPLIT);
    expect(report.problems).toEqual([SCREEN_OVER]);
    const css = build().map((a) =>
      a.path === "assets/lazy.css" ? asset(a.path, SCREEN_RAW, 30) : a,
    );
    expect(evaluateBundle(css, SPLIT).problems).toEqual([SCREEN_OVER]);
  });

  test("exactly at either limit passes, one byte over fails", () => {
    // lazy.css and common.js add 80 raw / 80 gzip to lazy.js.
    const atGzip = build({ screenJsGzip: SCREEN_GZIP - 80 });
    expect(evaluateBundle(atGzip, SPLIT).problems).toEqual([]);
    expect(evaluateBundle(build({ screenJsGzip: SCREEN_GZIP - 79 }), SPLIT).problems).toEqual([
      SCREEN_OVER,
    ]);
    const atRaw = build({ screenJsRaw: SCREEN_RAW - 80 });
    expect(evaluateBundle(atRaw, SPLIT).problems).toEqual([]);
    expect(evaluateBundle(build({ screenJsRaw: SCREEN_RAW - 79 }), SPLIT).problems).toEqual([
      SCREEN_OVER,
    ]);
  });

  test("a lazy chunk leaves the first-visit lines unchanged", () => {
    const small = evaluateBundle(build(), SPLIT).lines;
    const grown = evaluateBundle(build({ screenJsRaw: SCREEN_RAW - 80 }), SPLIT).lines;
    expect(lineOf(grown, "First-visit JS")).toBe(lineOf(small, "First-visit JS"));
    expect(lineOf(grown, "First-visit CSS")).toBe(lineOf(small, "First-visit CSS"));
  });

  test("a screen and the deferred shell each fail alone; full screens together hit the total lazy ceiling", () => {
    // The screen exactly full: lazy.css and common.js add 80.
    const screenFull = build({ screenJsRaw: SCREEN_RAW - 80, screenJsGzip: SCREEN_GZIP - 80 });
    expect(evaluateBundle(screenFull, SPLIT).problems).toEqual([]);
    const screenOver = screenFull.map((a) =>
      a.path === "assets/lazy.js" ? asset(a.path, a.raw, a.gzip + 1) : a,
    );
    expect(evaluateBundle(screenOver, SPLIT).problems).toEqual([SCREEN_OVER]);
    // The deferred shell exactly full: common.js adds 50 raw / 50 gzip to reveal.js.
    const shellFull = build({ sharedRaw: SHELL_RAW - 50, sharedGzip: SHELL_GZIP - 50 });
    expect(evaluateBundle(shellFull, SPLIT).problems).toEqual([]);
    const shellOver = shellFull.map((a) =>
      a.path === "assets/reveal.js" ? asset(a.path, a.raw + 1, a.gzip) : a,
    );
    expect(evaluateBundle(shellOver, SPLIT).problems).toEqual([SHELL_OVER]);
    // Two screens, the deferred shell, the map layer and the palette full: each passes its own limit, but 68,600 +
    // 68,600 + the shared 30,000 + 41,600 + 32,800 + 28,000 = 269,600 raw is over the ceiling.
    const full = { raw: SCREEN_RAW - 30_000, gzip: 1000 };
    const withReveal = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [
          SCREEN,
          ROUTE,
          "src/theme/reveal.ts",
          "src/shell/map/MapLayer.tsx",
          PALETTE,
        ],
      },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, imports: ["_both.js"] },
      [ROUTE]: { file: "assets/route.js", isDynamicEntry: true, imports: ["_both.js"] },
      "_both.js": { file: "assets/both.js" },
      "src/theme/reveal.ts": { file: "assets/reveal.js", isDynamicEntry: true },
      "src/shell/map/MapLayer.tsx": { file: "assets/layer.js", isDynamicEntry: true },
      [PALETTE]: { file: "assets/palette.js", isDynamicEntry: true },
    });
    const allFull = [
      ...sharing(full, full),
      asset("assets/reveal.js", SHELL_RAW, 1000),
      asset("assets/layer.js", MAP_LAYER_LIMIT.raw, 1000),
      asset("assets/palette.js", PALETTE_LIMIT.raw, 1000),
    ];
    expect(evaluateBundle(allFull, withReveal, null, TWO_SCREENS).problems).toEqual([TOTAL_OVER]);
  });

  test("with the real limits, a full screen and full shell buckets fit the ceiling; a second screen that takes the total one byte over fails it alone", () => {
    // One screen (98,600 / 34,000), the deferred shell (41,600 / 18,000), the map layer (32,800) and the palette
    // (28,000) all full are 201,000 raw, inside 267,500. A second screen of 66,500 raw brings the total exactly to the
    // ceiling; one byte more fails only the total: every screen is within the one per-screen limit (planning#207).
    const SECOND = "src/features/settings/SettingsScreen.tsx";
    const text = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [
          SCREEN,
          SECOND,
          "src/theme/reveal.ts",
          "src/shell/map/MapLayer.tsx",
          PALETTE,
        ],
      },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
      [SECOND]: { file: "assets/settings.js", isDynamicEntry: true },
      "src/theme/reveal.ts": { file: "assets/reveal.js", isDynamicEntry: true },
      "src/shell/map/MapLayer.tsx": { file: "assets/layer.js", isDynamicEntry: true },
      [PALETTE]: { file: "assets/palette.js", isDynamicEntry: true },
    });
    const second =
      TOTAL_LAZY_CEILING.raw - SCREEN_RAW - SHELL_RAW - MAP_LAYER_LIMIT.raw - PALETTE_LIMIT.raw;
    expect(second).toBe(66_500);
    const files = (raw: number) => [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", SCREEN_RAW, SCREEN_GZIP),
      asset("assets/settings.js", raw, 1000),
      asset("assets/reveal.js", SHELL_RAW, SHELL_GZIP),
      asset("assets/layer.js", MAP_LAYER_LIMIT.raw, 1000),
      asset("assets/palette.js", PALETTE_LIMIT.raw, 1000),
    ];
    expect(evaluateBundle(files(second), text).problems).toEqual([]);
    const report = evaluateBundle(files(second + 1), text);
    expect(report.problems).toEqual([TOTAL_OVER]);
    expect(lineOf(report.lines, "Total lazy")).toContain("267501 bytes raw");
  });

  test("a build with no screen prints no screen line and passes", () => {
    const only = manifest({ "index.html": { file: "assets/index.js", isEntry: true } });
    const report = evaluateBundle([asset("assets/index.js", 100, 50)], only);
    expect(report.problems).toEqual([]);
    expect(report.lines.filter((line) => line.startsWith("Lazy screen"))).toEqual([]);
  });

  test("each lazy line prints one decimal of percent used", () => {
    const lines = evaluateBundle(
      build({ screenJsRaw: 59_920, screenJsGzip: 14_920, sharedRaw: 15_950, sharedGzip: 6_950 }),
      SPLIT,
    ).lines;
    expect(lines).toContain(
      "Lazy screen nearby/Nearby: 60000 bytes raw (limit 98600; 60.9 percent used); 15000 bytes gzip (limit 34000; 44.1 percent used)",
    );
    expect(lines).toContain(
      "Deferred shell: 16000 bytes raw (limit 41600; 38.5 percent used); 7000 bytes gzip (limit 18000; 38.9 percent used)",
    );
    expect(lines).toContain(
      "Total lazy: 75950 bytes raw (ceiling 267500; 28.4 percent used); 21950 bytes gzip (ceiling 96100; 22.8 percent used)",
    );
  });
});

const own = (extra: Record<string, readonly [number, number]> = {}): Asset[] => {
  const sizes: Record<string, readonly [number, number]> = {
    "assets/index.js": [100, 50],
    "assets/nearby.js": [100, 50],
    "assets/nearby.css": [10, 10],
    "assets/nearby-private.js": [100, 50],
    "assets/route.js": [100, 50],
    "assets/route-private.js": [100, 50],
    "assets/both.js": [100, 50],
    "assets/both.css": [10, 10],
    ...extra,
  };
  return Object.entries(sizes).map(([path, [raw, gzip]]) => asset(path, raw, gzip));
};

describe("a screen counts its full static closure; a chunk two roots reach counts in each", () => {
  /** Nearby imports a private `_` chunk; Route imports a private one and one both import. */
  const OWN = manifest({
    "index.html": {
      file: "assets/index.js",
      isEntry: true,
      dynamicImports: [SCREEN, ROUTE],
    },
    [SCREEN]: {
      file: "assets/nearby.js",
      imports: ["_nearby-private.js", "_both.js"],
      css: ["assets/nearby.css"],
    },
    [ROUTE]: { file: "assets/route.js", imports: ["_route-private.js", "_both.js"] },
    "_nearby-private.js": { file: "assets/nearby-private.js" },
    "_route-private.js": { file: "assets/route-private.js" },
    "_both.js": { file: "assets/both.js", css: ["assets/both.css"] },
  });

  test("a heavy private chunk fails ITS screen's limit, not the other screen's", () => {
    const heavy = own({ "assets/nearby-private.js": [100, SCREEN_GZIP] });
    expect(evaluateBundle(heavy, OWN, null, TWO_SCREENS).problems).toEqual([SCREEN_OVER]);
    const heavyRoute = own({ "assets/route-private.js": [SCREEN_RAW, 50] });
    expect(evaluateBundle(heavyRoute, OWN, null, TWO_SCREENS).problems).toEqual([ROUTE_OVER]);
  });

  test("each file is listed under every bucket that counts it; a chunk both screens import is in both", () => {
    const lines = evaluateBundle(own(), OWN, null, TWO_SCREENS).lines;
    expect(lines).toContain("  assets/nearby-private.js: 100 raw; 50 gzip; lazy (nearby/Nearby)");
    expect(lines).toContain("  assets/nearby.css: 10 raw; 10 gzip; lazy (nearby/Nearby)");
    expect(lines).toContain("  assets/route-private.js: 100 raw; 50 gzip; lazy (route/Route)");
    expect(lines).toContain(
      "  assets/both.js: 100 raw; 50 gzip; lazy (nearby/Nearby, route/Route)",
    );
    expect(lines).toContain(
      "  assets/both.css: 10 raw; 10 gzip; lazy (nearby/Nearby, route/Route)",
    );
    // Nearby: nearby.js, nearby.css, nearby-private.js, both.js, both.css; Route: route.js, route-private.js, both.
    expect(lineOf(lines, "Lazy screen nearby/Nearby")).toContain("320 bytes raw");
    expect(lineOf(lines, "Lazy screen route/Route")).toContain("310 bytes raw");
    // Each file once: 100 * 5 + 10 * 2.
    expect(lineOf(lines, "Total lazy")).toContain("520 bytes raw");
  });

  test("a heavy chunk both screens import fails both screens by name, and nothing else", () => {
    const heavy = own({ "assets/both.js": [100, SCREEN_GZIP] });
    expect(evaluateBundle(heavy, OWN, null, TWO_SCREENS).problems).toEqual([
      SCREEN_OVER,
      ROUTE_OVER,
    ]);
  });

  test("a chunk a screen and a deferred shell root both import counts in both", () => {
    const mixed = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [SCREEN, "src/theme/reveal.ts"],
      },
      [SCREEN]: { file: "assets/nearby.js", imports: ["_x.js"] },
      "src/theme/reveal.ts": { file: "assets/reveal.js", imports: ["_x.js"] },
      "_x.js": { file: "assets/x.js" },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", 100, 50),
      asset("assets/reveal.js", 100, 50),
      asset("assets/x.js", 100, 50),
    ];
    expect(evaluateBundle(files, mixed).lines).toContain(
      "  assets/x.js: 100 raw; 50 gzip; lazy (deferred-shell, nearby/Nearby)",
    );
  });

  test("a file two screens list counts in both, in either manifest order", () => {
    const twice = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [SCREEN, ROUTE] },
      [SCREEN]: { file: "assets/nearby.js", css: ["assets/both.css"] },
      [ROUTE]: { file: "assets/route.js", css: ["assets/both.css"] },
    });
    const files = [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", 100, 50),
      asset("assets/route.js", 100, 50),
      // With each screen's 50 gzip of JS, both screens are exactly at their gzip limit.
      asset("assets/both.css", 10, SCREEN_GZIP - 50),
    ];
    const forward = evaluateBundle(files, twice, null, TWO_SCREENS);
    expect(forward.lines).toContain(
      `  assets/both.css: 10 raw; ${SCREEN_GZIP - 50} gzip; lazy (nearby/Nearby, route/Route)`,
    );
    expect(forward.problems).toEqual([]);
    const reversed = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [ROUTE, SCREEN] },
      [ROUTE]: { file: "assets/route.js", css: ["assets/both.css"] },
      [SCREEN]: { file: "assets/nearby.js", css: ["assets/both.css"] },
    });
    expect(evaluateBundle(files, reversed, null, TWO_SCREENS).lines).toContain(
      `  assets/both.css: 10 raw; ${SCREEN_GZIP - 50} gzip; lazy (nearby/Nearby, route/Route)`,
    );
    const over = files.map((a) =>
      a.path === "assets/both.css" ? asset(a.path, 10, SCREEN_GZIP - 49) : a,
    );
    expect(evaluateBundle(over, twice, null, TWO_SCREENS).problems).toEqual([
      SCREEN_OVER,
      ROUTE_OVER,
    ]);
    expect(evaluateBundle(over, reversed, null, TWO_SCREENS).problems).toEqual([
      SCREEN_OVER,
      ROUTE_OVER,
    ]);
  });

  test("a deferred shell root's static imports count in the deferred shell", () => {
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
    expect(report.lines).toContain(
      `  assets/b.js: 1 raw; ${SHELL_GZIP} gzip; lazy (deferred-shell)`,
    );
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
    expect(lineOf(report.lines, "Lazy screen nearby/Nearby")).toContain("1 bytes raw");
    expect(lineOf(report.lines, "First-visit CSS")).toContain("40 bytes raw");
  });

  test("a lazy chunk reaching a first-visit chunk does not take it from the first visit", () => {
    const report = evaluateBundle(build(), SPLIT);
    expect(report.lines).toContain("  assets/shared.js: 500 raw; 200 gzip; first-visit");
    expect(lineOf(report.lines, "Lazy screen nearby/Nearby")).toContain("2080 bytes raw");
  });
});

const alone = (key: string, file: string, size: readonly [number, number]) => {
  const one = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [key] },
    [key]: { file, isDynamicEntry: true },
  });
  return evaluateBundle([asset("assets/index.js", 100, 50), asset(file, ...size)], one);
};

describe("deferred shell limit", () => {
  test("over the raw limit fails with the deferred shell message alone", () => {
    expect(evaluateBundle(build({ sharedRaw: SHELL_RAW }), SPLIT).problems).toEqual([SHELL_OVER]);
  });

  test("over the gzip limit fails with the deferred shell message alone", () => {
    const report = evaluateBundle(build({ sharedGzip: SHELL_GZIP }), SPLIT);
    expect(report.problems).toEqual([SHELL_OVER]);
  });

  test("exactly at the limit passes, one byte over either fails", () => {
    // common.js adds 50 raw / 50 gzip to reveal.js.
    const at = build({ sharedRaw: SHELL_RAW - 50, sharedGzip: SHELL_GZIP - 50 });
    expect(evaluateBundle(at, SPLIT).problems).toEqual([]);
    const gz = build({ sharedRaw: SHELL_RAW - 50, sharedGzip: SHELL_GZIP - 49 });
    expect(evaluateBundle(gz, SPLIT).problems).toEqual([SHELL_OVER]);
    const rw = build({ sharedRaw: SHELL_RAW - 49, sharedGzip: SHELL_GZIP - 50 });
    expect(evaluateBundle(rw, SPLIT).problems).toEqual([SHELL_OVER]);
  });

  test("the web-vitals chunk is deferred shell whatever version or install layout its key names", () => {
    for (const key of [
      "../../node_modules/.bun/web-vitals@6.2.3/node_modules/web-vitals/dist/web-vitals.js",
      "../../node_modules/.bun/web-vitals@7.0.0/node_modules/web-vitals/dist/web-vitals.js",
      "node_modules/web-vitals/dist/web-vitals.js",
      "/abs/node_modules/web-vitals/dist/web-vitals.js",
    ]) {
      const report = alone(key, "assets/web-vitals.js", [8000, 3000]);
      expect(report.problems, key).toEqual([]);
      expect(report.lines, key).toContain(
        "  assets/web-vitals.js: 8000 raw; 3000 gzip; lazy (deferred-shell)",
      );
    }
  });

  test("the service worker registration chunk is a deferred shell root (METRO-106), counted against its limit and not left unclassified", () => {
    const report = alone("src/sw/register.ts", "assets/register.js", [2164, 1041]);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "  assets/register.js: 2164 raw; 1041 gzip; lazy (deferred-shell)",
    );
    expect(alone("src/sw/register.ts", "assets/register.js", [SHELL_RAW + 1, 10]).problems).toEqual(
      [SHELL_OVER],
    );
  });

  test("the vitals sender chunk is a deferred shell root (planning#185), counted against its limit and not left unclassified", () => {
    const report = alone("src/vitals-report.ts", "assets/vitals-report.js", [652, 412]);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "  assets/vitals-report.js: 652 raw; 412 gzip; lazy (deferred-shell)",
    );
    expect(
      alone("src/vitals-report.ts", "assets/vitals-report.js", [SHELL_RAW + 1, 10]).problems,
    ).toEqual([SHELL_OVER]);
  });

  test("a top-level module of src/shell/ is a deferred shell root (the rev-10 nav, controls and map layer)", () => {
    for (const key of [
      "src/shell/SectionNav.tsx",
      "src/shell/Controls.tsx",
      "src/shell/map-layer.ts",
    ]) {
      const report = alone(key, "assets/part.js", [4815, 1642]);
      expect(report.problems, key).toEqual([]);
      expect(report.lines, key).toContain(
        "  assets/part.js: 4815 raw; 1642 gzip; lazy (deferred-shell)",
      );
      expect(alone(key, "assets/part.js", [SHELL_RAW + 1, 10]).problems, key).toEqual([SHELL_OVER]);
    }
  });

  test("the maps adapter and the reveal helper are deferred shell roots, counted against its limit", () => {
    expect(
      alone("src/adapters/maps/index.ts", "assets/m.js", [5800, SHELL_GZIP + 1]).problems,
    ).toEqual([SHELL_OVER]);
    expect(alone("src/theme/reveal.ts", "assets/r.js", [SHELL_RAW + 1, 10]).problems).toEqual([
      SHELL_OVER,
    ]);
  });
});

/** index.html, one lazy chunk under `key` that the route table does not load, with its CSS. */
const withNew = (key: string) =>
  manifest(
    {
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        dynamicImports: [key, "src/theme/reveal.ts"],
      },
      [key]: { file: "assets/new.js", isDynamicEntry: true, css: ["assets/new.css"] },
      "src/theme/reveal.ts": { file: "assets/reveal.js", isDynamicEntry: true },
    },
    [key],
  );

/** Route and fare's chunk with a private chunk of its own; `routed` says whether the route table loads it. */
const chain = (routed: boolean) =>
  manifest(
    {
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [ROUTE] },
      [ROUTE]: { file: "assets/route.js", imports: ["_private.js"] },
      "_private.js": { file: "assets/private.js" },
    },
    routed ? [] : [ROUTE],
  );

/** Route and fare's chunk with only a CSS file; `routed` says whether the route table loads it. */
const cssOnly = (routed: boolean) =>
  manifest(
    {
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [ROUTE] },
      [ROUTE]: { file: "assets/route.woff2", css: ["assets/route.css"] },
    },
    routed ? [] : [ROUTE],
  );

describe("fail closed on an unclassified chunk", () => {
  const files = [
    asset("assets/index.js", 100, 50),
    asset("assets/reveal.js", 40, 40),
    asset("assets/new.js", 10, 10),
    asset("assets/new.css", 10, 10),
  ];

  test("a lazy chunk the route table does not load, not even one under src/features/, fails whatever its size, with no listing", () => {
    expect(evaluateBundle(files, withNew(ROUTE))).toEqual({
      lines: [],
      problems: [unclassified(ROUTE)],
    });
  });

  test("a lazy part of a feature that a screen imports dynamically is no screen: unclassified, it fails", () => {
    const HEAVY = "src/features/nearby/Heavy.tsx";
    const part = manifest(
      {
        "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE_KEY] },
        [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, dynamicImports: [HEAVY] },
        [HEAVY]: { file: "assets/heavy.js", isDynamicEntry: true },
      },
      [HEAVY],
    );
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/nearby.js", 1, 1),
      asset("assets/heavy.js", 1, 1),
    ];
    expect(evaluateBundle(three, part).problems).toEqual([unclassified(HEAVY)]);
  });

  test("a route table lookalike does not make the chunks it loads screens", () => {
    const lookalike = manifest(
      {
        "index.html": {
          file: "assets/index.js",
          isEntry: true,
          dynamicImports: ["x/src/routes.tsx"],
        },
        "x/src/routes.tsx": { file: "assets/routes.js", dynamicImports: [ROUTE] },
        [ROUTE]: { file: "assets/route.js", isDynamicEntry: true },
      },
      [ROUTE],
    );
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/routes.js", 1, 1),
      asset("assets/route.js", 1, 1),
    ];
    expect(evaluateBundle(three, lookalike).problems).toEqual([
      unclassified("x/src/routes.tsx", ROUTE),
    ]);
  });

  test("a feature chunk is not deferred shell just because it is lazy or looks like a deferred shell root", () => {
    for (const key of [
      "lazy.js",
      "src/features/nearby/Nearby.test.tsx",
      "src/features/nearby/Nearby.tsx.map",
      "x/src/features/nearby/Nearby.tsx",
      "src/features/Nearby.tsx",
      "src/features/nearby/deep/Nearby.tsx",
      "src/featuresx/nearby/Nearby.tsx",
      "src/routes.ts",
      "src/routes.tsx.map",
      "x/src/routes.tsx",
      "src/routes.test.tsx",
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
    ])
      expect(evaluateBundle(files, withNew(key)).problems, key).toEqual([unclassified(key)]);
  });

  test("a Rollup common chunk no screen or deferred shell root reaches is unclassified", () => {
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
  });

  test("chunks only an unclassified chunk reaches are unclassified too, in manifest order", () => {
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/route.js", 1, 1),
      asset("assets/private.js", 1, 1),
    ];
    expect(evaluateBundle(three, chain(false)).problems).toEqual([
      unclassified(ROUTE, "_private.js"),
    ]);
    // Once the route table loads it, the chunk is a screen, and its private chunk is its own.
    expect(evaluateBundle(three, chain(true)).problems).toEqual([]);
  });

  test("every unclassified key is named, in manifest order", () => {
    const two = manifest(
      {
        "index.html": {
          file: "assets/index.js",
          isEntry: true,
          dynamicImports: ["src/features/b/B.tsx", "src/features/a/A.tsx"],
        },
        "src/features/b/B.tsx": { file: "assets/b.js", isDynamicEntry: true },
        "src/features/a/A.tsx": { file: "assets/a.js", isDynamicEntry: true },
      },
      ["src/features/b/B.tsx", "src/features/a/A.tsx"],
    );
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/a.js", 1, 1),
      asset("assets/b.js", 1, 1),
    ];
    expect(evaluateBundle(three, two).problems).toEqual([
      unclassified("src/features/b/B.tsx", "src/features/a/A.tsx"),
    ]);
  });

  test("a classified screen does not hide an unclassified one", () => {
    const mixed = manifest(
      {
        "index.html": {
          file: "assets/index.js",
          isEntry: true,
          dynamicImports: [SCREEN, "src/features/line/Line.tsx"],
        },
        [SCREEN]: { file: "assets/lazy.js", isDynamicEntry: true },
        "src/features/line/Line.tsx": { file: "assets/line.js", isDynamicEntry: true },
      },
      ["src/features/line/Line.tsx"],
    );
    const three = [
      asset("assets/index.js", 100, 50),
      asset("assets/lazy.js", 1, 1),
      asset("assets/line.js", 1, 1),
    ];
    expect(evaluateBundle(three, mixed).problems).toEqual([
      unclassified("src/features/line/Line.tsx"),
    ]);
  });

  test("a build whose lazy chunks are all classified is not affected", () => {
    expect(evaluateBundle(build(), SPLIT).problems).toEqual([]);
  });

  test("non-code assets in the manifest (fonts) need no class", () => {
    const withFont = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, assets: ["assets/f.woff2"] },
      "src/styles/fonts/f.woff2": { file: "assets/f.woff2", src: "src/styles/fonts/f.woff2" },
    });
    expect(evaluateBundle([asset("assets/index.js", 100, 50)], withFont).problems).toEqual([]);
  });

  test("a lazy chunk with only a CSS file is classified by its key like any other", () => {
    const two = [asset("assets/index.js", 100, 50), asset("assets/route.css", 1, 1)];
    expect(evaluateBundle(two, cssOnly(false)).problems).toEqual([unclassified(ROUTE)]);
    expect(evaluateBundle(two, cssOnly(true)).problems).toEqual([]);
  });
});

test("a dynamic import inside a static chunk is not followed", () => {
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
  expect(report.lines).toContain("  assets/deep.js: 50000 raw; 9000 gzip; lazy (nearby/Nearby)");
  expect(report.lines).toContain(
    "First-visit JS: 200 bytes raw; 100 bytes gzip (budget 250000 / 80000)",
  );
  expect(report.lines).toContain(
    "First-visit CSS: 0 bytes raw; 0 bytes gzip (budget 20000 / 6000)",
  );
});

test("gzip is computed per file and summed, as the totals do", () =>
  fixture(async (root) => {
    const a = "a".repeat(5000);
    const b = "b".repeat(3000) + "c".repeat(100);
    await writeFile(join(root, "assets", "index.js"), a);
    await writeFile(join(root, "assets", "shared.js"), b);
    await writeFile(join(root, "assets", "index.css"), "x");
    await writeFile(join(root, "assets", "shared.css"), "y");
    await writeFile(join(root, "assets", "lazy.js"), "z");
    await writeFile(join(root, "assets", "lazy.css"), "w");
    await writeFile(join(root, "assets", "reveal.js"), "r");
    await writeFile(join(root, "assets", "common.js"), "c");
    const assets = await collectAssets(root);
    const lines = evaluateBundle(assets, SPLIT).lines;
    expect(lineOf(lines, "First-visit JS")).toContain(
      `${5000 + 3100} bytes raw; ${gzipSync(a).length + gzipSync(b).length} bytes gzip`,
    );
    expect(lineOf(lines, "First-visit CSS")).toContain(
      `2 bytes raw; ${2 * gzipSync("x").length} bytes gzip`,
    );
    expect(lineOf(lines, "Lazy screen nearby/Nearby")).toContain(
      `${3 * gzipSync("z").length} bytes gzip`,
    );
  }));

test("a missing, unparsable, entry-less or dangling manifest fails closed with the one fixed message", () => {
  const files = build();
  const dangling = manifest({ "index.html": { file: "assets/gone.js", isEntry: true } });
  for (const text of [
    null,
    "{garbage",
    "[]",
    manifest({}),
    manifest({ x: { file: "a.js" } }),
    dangling,
  ])
    expect(evaluateBundle(files, text), String(text)).toEqual({
      lines: [],
      problems: [MANIFEST_FAILURE],
    });
  // A CSS file named by the manifest but not on disk also fails.
  const noCss = files.filter((a) => a.path !== "assets/shared.css");
  expect(evaluateBundle(noCss, SPLIT).problems).toEqual([MANIFEST_FAILURE]);
  // An import key the manifest lacks fails too.
  const lacking = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, imports: ["_x"] },
  });
  expect(evaluateBundle(files, lacking).problems).toEqual([MANIFEST_FAILURE]);
});

test("no artifacts fail with the existing message", () => {
  expect(evaluateBundle([], SPLIT).problems).toEqual(["No production JS/CSS artifacts found"]);
  expect(evaluateBundle([asset("a.js", 0, 20)], SPLIT).problems).toEqual([
    "No production JS/CSS artifacts found",
  ]);
});

test("bundleMain reads the manifest from disk: exit 0 within budget, 1 over (output is parseable)", () =>
  fixture(async (root) => {
    await mkdir(join(root, ".vite"));
    await writeFile(
      join(root, ".vite", "manifest.json"),
      manifest({
        "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [SCREEN] },
        [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
      }),
    );
    await writeFile(join(root, "assets", "index.js"), "console.log(1);\n");
    await writeFile(join(root, "assets", "nearby.js"), "console.log(2);\n");
    const lines: string[] = [];
    const log = console.log;
    console.log = (line: string) => void lines.push(line);
    try {
      expect(await bundleMain([root])).toBe(0);
    } finally {
      console.log = log;
    }
    expect(lines.at(-9)).toMatch(
      /^First-visit JS: \d+ bytes raw; \d+ bytes gzip \(budget \d+ \/ \d+\)$/u,
    );
    expect(lines.at(-8)).toMatch(
      /^First-visit CSS: \d+ bytes raw; \d+ bytes gzip \(budget \d+ \/ \d+\)$/u,
    );
    expect(lines.at(-7)).toMatch(
      /^First-visit preload: \d+ bytes raw \(limit \d+; \d+\.\d percent used\); \d+ bytes gzip \(limit \d+; \d+\.\d percent used\)$/u,
    );
    expect(lines.at(-6)).toMatch(
      /^Home screen preload: \d+ bytes raw \(limit \d+; \d+\.\d percent used\); \d+ bytes gzip \(limit \d+; \d+\.\d percent used\)$/u,
    );
    expect(lines.at(-5)).toMatch(
      /^Lazy screen nearby\/Nearby: \d+ bytes raw \(limit \d+; \d+\.\d percent used\); \d+ bytes gzip \(limit \d+; \d+\.\d percent used\)$/u,
    );
    expect(lines.at(-4)).toMatch(
      /^Deferred shell: \d+ bytes raw \(limit \d+; \d+\.\d percent used\); \d+ bytes gzip \(limit \d+; \d+\.\d percent used\)$/u,
    );
    expect(lines.at(-3)).toMatch(
      /^Map layer: \d+ bytes raw \(limit \d+; \d+\.\d percent used\); \d+ bytes gzip \(limit \d+; \d+\.\d percent used\)$/u,
    );
    expect(lines.at(-2)).toMatch(
      /^Palette: \d+ bytes raw \(limit \d+; \d+\.\d percent used\); \d+ bytes gzip \(limit \d+; \d+\.\d percent used\)$/u,
    );
    expect(lines.at(-1)).toMatch(
      /^Total lazy: \d+ bytes raw \(ceiling \d+; \d+\.\d percent used\); \d+ bytes gzip \(ceiling \d+; \d+\.\d percent used\)$/u,
    );
    // Highly compressible, so only raw is exceeded.
    await writeFile(join(root, "assets", "index.js"), "x".repeat(FIRST_VISIT_JS_BUDGET.raw + 1));
    const error = console.error;
    const errors: string[] = [];
    console.error = (line: string) => void errors.push(line);
    console.log = (line: string) => void sunk.push(line);
    try {
      expect(await bundleMain([root])).toBe(1);
    } finally {
      console.log = log;
      console.error = error;
    }
    // ADR-0035: a limit failure ends with the one cut-bytes-first line.
    expect(errors).toEqual([JS_OVER, CUT_BYTES_FIRST]);
  }));

test("bundleMain fails closed when the manifest file is missing", () =>
  fixture(async (root) => {
    await writeFile(join(root, "assets", "index.js"), "console.log(1);\n");
    const log = console.log;
    const error = console.error;
    const errors: string[] = [];
    console.log = (line: string) => void sunk.push(line);
    console.error = (line: string) => void errors.push(line);
    try {
      expect(await bundleMain([root])).toBe(1);
    } finally {
      console.log = log;
      console.error = error;
    }
    expect(errors).toEqual([MANIFEST_FAILURE]);
  }));

test("bundleMain fails closed on an unclassified lazy chunk read from disk", () =>
  fixture(async (root) => {
    await mkdir(join(root, ".vite"));
    await writeFile(
      join(root, ".vite", "manifest.json"),
      manifest(
        {
          "index.html": {
            file: "assets/index.js",
            isEntry: true,
            dynamicImports: ["src/features/station/Station.tsx"],
          },
          "src/features/station/Station.tsx": { file: "assets/station.js", isDynamicEntry: true },
        },
        ["src/features/station/Station.tsx"],
      ),
    );
    await writeFile(join(root, "assets", "index.js"), "console.log(1);\n");
    await writeFile(join(root, "assets", "station.js"), "console.log(2);\n");
    const log = console.log;
    const error = console.error;
    const errors: string[] = [];
    console.log = (line: string) => void sunk.push(line);
    console.error = (line: string) => void errors.push(line);
    try {
      expect(await bundleMain([root])).toBe(1);
    } finally {
      console.log = log;
      console.error = error;
    }
    expect(errors).toEqual([unclassified("src/features/station/Station.tsx")]);
  }));

test("an emitted JS or CSS file the manifest does not list fails closed with the stale-manifest message", () => {
  const files = build();
  for (const orphan of ["assets/orphan.js", "assets/orphan.css"])
    expect(evaluateBundle([...files, asset(orphan, 10, 10)], SPLIT), orphan).toEqual({
      lines: [],
      problems: [MANIFEST_STALE],
    });
});

test("a file the manifest names but the disk lacks fails with the missing-file message", () => {
  // The lazy chunk is only dynamic, so it is not in the first-visit set; the entry is.
  const noLazy = build().filter((a) => a.path !== "assets/lazy.js");
  expect(evaluateBundle(noLazy, SPLIT).problems).toEqual([]);
  const noEntry = build().filter((a) => a.path !== "assets/index.js");
  expect(evaluateBundle(noEntry, SPLIT).problems).toEqual([MANIFEST_FAILURE]);
});

test("a diamond: a static chunk with CSS shared by the entry's chain and a lazy importer counts once", () => {
  const diamond = manifest({
    "index.html": {
      file: "assets/index.js",
      isEntry: true,
      imports: ["_left.js", "_right.js"],
      dynamicImports: [SCREEN],
    },
    "_left.js": { file: "assets/left.js", imports: ["_shared.js"] },
    "_right.js": { file: "assets/right.js", imports: ["_shared.js"] },
    "_shared.js": { file: "assets/shared.js", css: ["assets/shared.css"] },
    [SCREEN]: {
      file: "assets/lazy.js",
      imports: ["_shared.js", "_right.js"],
      css: ["assets/lazy.css"],
    },
  });
  const assets = [
    asset("assets/index.js", 100, 10),
    asset("assets/left.js", 200, 20),
    asset("assets/right.js", 300, 30),
    asset("assets/shared.js", 400, 40),
    asset("assets/shared.css", 50, 5),
    asset("assets/lazy.js", 60_000, 6000),
    asset("assets/lazy.css", 7000, 700),
  ];
  const report = evaluateBundle(assets, diamond);
  expect(report.problems).toEqual([]);
  expect(report.lines).toContain(
    "First-visit JS: 1000 bytes raw; 100 bytes gzip (budget 250000 / 80000)",
  );
  expect(report.lines).toContain(
    "First-visit CSS: 50 bytes raw; 5 bytes gzip (budget 20000 / 6000)",
  );
  expect(report.lines).toContain("  assets/lazy.css: 7000 raw; 700 gzip; lazy (nearby/Nearby)");
  expect(report.lines).toContain("  assets/shared.css: 50 raw; 5 gzip; first-visit");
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
  expect(lines).toContain(
    "  assets/both.css: 10 raw; 7 gzip; lazy (deferred-shell, nearby/Nearby)",
  );
  expect(lineOf(lines, "Lazy screen nearby/Nearby")).toContain("nearby/Nearby: 11 bytes raw");
  expect(lineOf(lines, "Deferred shell")).toContain("shell: 11 bytes raw");
  expect(lineOf(lines, "Total lazy")).toContain("lazy: 12 bytes raw");
});

test("METRO-105 a classic head script from public/ counts as first-visit JS and is not an orphan", () => {
  const withHead = [...build(), asset("theme-boot.js", 400, 250)];
  const report = evaluateBundle(withHead, SPLIT);
  expect(report.problems).toEqual([]);
  expect(report.lines).toContain("  theme-boot.js: 400 raw; 250 gzip; first-visit");
  expect(report.lines).toContain(
    `First-visit JS: ${1000 + 500 + 400} bytes raw; ${400 + 200 + 250} bytes gzip (budget 250000 / 80000)`,
  );
  expect(report.lines).toContain(
    `First-visit CSS: ${10 + 20} bytes raw; ${10 + 20} bytes gzip (budget 20000 / 6000)`,
  );
  const without = evaluateBundle(build(), SPLIT);
  expect(without.problems).toEqual([]);
  expect(without.lines.some((line) => line.includes("theme-boot.js"))).toBe(false);
});

test("METRO-105 the head script counts against the first-visit JS limit", () => {
  const nearlyFull = build({ indexJs: [FIRST_VISIT_JS_BUDGET.raw - 800, 400] });
  expect(evaluateBundle(nearlyFull, SPLIT).problems).toEqual([]);
  expect(evaluateBundle([...nearlyFull, asset("theme-boot.js", 400, 200)], SPLIT).problems).toEqual(
    [JS_OVER],
  );
});

const HTML_WITH_BOOT = '<head><script src="/theme-boot.js"></script></head>';

test("METRO-105 the gate fails closed when index.html loads theme-boot.js and the build lacks it", () => {
  expect(evaluateBundle(build(), SPLIT, HTML_WITH_BOOT).problems).toEqual([HEAD_SCRIPT_MISSING]);
  expect(evaluateBundle(build(), SPLIT, HTML_WITH_BOOT).lines).toEqual([]);
});

test("METRO-105 a present head script, or one index.html does not load, passes", () => {
  const withBoot = [...build(), asset("theme-boot.js", 400, 250)];
  expect(evaluateBundle(withBoot, SPLIT, HTML_WITH_BOOT).problems).toEqual([]);
  expect(evaluateBundle(build(), SPLIT, "<head></head>").problems).toEqual([]);
  expect(evaluateBundle(build(), SPLIT, null).problems).toEqual([]);
});

test("METRO-105 bundleMain reads index.html: a loaded head script missing from the build exits 1", () =>
  fixture(async (root) => {
    await mkdir(join(root, ".vite"));
    await writeFile(
      join(root, ".vite", "manifest.json"),
      manifest({ "index.html": { file: "assets/index.js", isEntry: true } }),
    );
    await writeFile(join(root, "assets", "index.js"), "console.log(1);\n");
    await writeFile(join(root, "index.html"), HTML_WITH_BOOT);
    const errors: string[] = [];
    const error = console.error;
    console.error = (line: string) => void errors.push(line);
    try {
      expect(await bundleMain([root])).toBe(1);
    } finally {
      console.error = error;
    }
    expect(errors).toEqual([HEAD_SCRIPT_MISSING]);
    await writeFile(join(root, "theme-boot.js"), "void 0;\n");
    const log = console.log;
    console.log = (line: string) => void sunk.push(line);
    try {
      expect(await bundleMain([root])).toBe(0);
    } finally {
      console.log = log;
    }
  }));

async function disk(root: string, chunk: string, worker: boolean) {
  await mkdir(join(root, ".vite"));
  await writeFile(
    join(root, ".vite", "manifest.json"),
    manifest({ "index.html": { file: "assets/index.js", isEntry: true } }),
  );
  await writeFile(join(root, "assets", "index.js"), chunk);
  if (worker) await writeFile(join(root, "sw.js"), "self.addEventListener('fetch',()=>{});\n");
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

/** The base build plus the 404 page's two files (planning#324). */
const notFoundBuild = (css: number, cssGzip: number) => [
  ...build(),
  asset("assets/not-found-b.css", css, cssGzip),
  asset("assets/not-found-c.js", 400, 300),
];

describe("the 404 page bucket (planning#324)", () => {
  const PAGE =
    '<script src="/theme-boot.js"></script><link rel="preload" href="/assets/font-a.woff2" as="font">' +
    '<link rel="stylesheet" href="/assets/not-found-b.css"><script src="/assets/not-found-c.js"></script>';
  const OVER = `404 page limit exceeded: ${NOT_FOUND_PAGE_LIMIT.raw} raw / ${NOT_FOUND_PAGE_LIMIT.gzip} gzip bytes`;
  const run = (assets: readonly Asset[], html: string | null = PAGE) =>
    evaluateBundle(assets, SPLIT, null, LAZY_MODEL, false, html);

  test("the 404 page limit is pinned: 17400 raw / 5300 gzip", () => {
    expect(NOT_FOUND_PAGE_LIMIT).toEqual({ raw: 17_400, gzip: 5_300 });
  });

  test("notFoundFiles: the stylesheets and scripts 404.html loads, not the shared head script or the font", () => {
    expect(notFoundFiles(PAGE)).toEqual(["assets/not-found-b.css", "assets/not-found-c.js"]);
    expect(notFoundFiles(null)).toEqual([]);
  });

  test("its files are not orphans, are labelled, are never first-visit and print their own line", () => {
    const base = run(build(), null);
    const report = run(notFoundBuild(1000, 500));
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  assets/not-found-b.css: 1000 raw; 500 gzip; 404 page");
    expect(report.lines.at(-1)).toBe(
      "404 page: 1400 bytes raw (limit 17400; 8.0 percent used); 800 bytes gzip (limit 5300; 15.1 percent used)",
    );
    expect(
      report.lines.filter((line) => !line.includes("not-found") && !line.startsWith("404 page")),
    ).toEqual(base.lines);
    // Without 404.html the same files are orphans.
    expect(run(notFoundBuild(1000, 500), null)).toEqual({ lines: [], problems: [MANIFEST_STALE] });
  });

  test("over the raw or the gzip limit fails with the 404 page message alone", () => {
    expect(run(notFoundBuild(NOT_FOUND_PAGE_LIMIT.raw, 10)).problems).toEqual([OVER]);
    expect(run(notFoundBuild(10, NOT_FOUND_PAGE_LIMIT.gzip)).problems).toEqual([OVER]);
    expect(
      run(notFoundBuild(NOT_FOUND_PAGE_LIMIT.raw - 400, NOT_FOUND_PAGE_LIMIT.gzip - 300)).problems,
    ).toEqual([]);
  });

  test("a file 404.html loads that the build lacks fails closed", () => {
    expect(run(build())).toEqual({ lines: [], problems: [NOT_FOUND_MISSING] });
  });

  test("bundleMain: a build without 404.html exits 1 with the fixed message", () =>
    fixture(async (root) => {
      await disk(root, "console.log(1);\n", false);
      expect((await runGate(root)).code).toBe(0);
      await rm(join(root, "404.html"));
      const result = await runGate(root);
      expect(result.code).toBe(1);
      expect(result.errors).toEqual([NOT_FOUND_PAGE_MISSING]);
    }));
});

describe("the offline shell worker bucket (METRO-106)", () => {
  const WORKER_OVER = `Worker limit exceeded: ${WORKER_LIMIT.raw} raw / ${WORKER_LIMIT.gzip} gzip bytes`;

  test("the worker limit is pinned: 6300 raw / 2900 gzip", () => {
    expect(WORKER_LIMIT).toEqual({ raw: 6_300, gzip: 2_900 });
  });

  test("sw.js is not an orphan, is labelled worker, is never first-visit, prints its own line and leaves the other buckets alone", () => {
    const base = evaluateBundle(build(), SPLIT);
    const report = evaluateBundle([...build(), asset("sw.js", 3000, 1200)], SPLIT);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain("  sw.js: 3000 raw; 1200 gzip; worker");
    expect(report.lines.at(-1)).toBe(
      "Worker: 3000 bytes raw (limit 6300; 47.6 percent used); 1200 bytes gzip (limit 2900; 41.4 percent used)",
    );
    // Every other line is the base build's, unchanged: not first-visit, not lazy, not in any lazy bucket.
    expect(
      report.lines.filter((line) => !line.includes("sw.js") && !line.startsWith("Worker")),
    ).toEqual(base.lines);
    expect(evaluateBundle(build(), SPLIT).lines.some((line) => line.startsWith("Worker"))).toBe(
      false,
    );
  });

  test("over the raw or the gzip limit fails with the worker message alone", () => {
    expect(
      evaluateBundle([...build(), asset("sw.js", WORKER_LIMIT.raw + 1, 10)], SPLIT).problems,
    ).toEqual([WORKER_OVER]);
    expect(
      evaluateBundle([...build(), asset("sw.js", 10, WORKER_LIMIT.gzip + 1)], SPLIT).problems,
    ).toEqual([WORKER_OVER]);
    expect(
      evaluateBundle([...build(), asset("sw.js", WORKER_LIMIT.raw, WORKER_LIMIT.gzip)], SPLIT)
        .problems,
    ).toEqual([]);
  });

  test("a stray worker-like file is still an orphan", () => {
    for (const name of ["sw2.js", "service-worker.js", "assets/sw.js"]) {
      expect(evaluateBundle([...build(), asset(name, 10, 10)], SPLIT), name).toEqual({
        lines: [],
        problems: [MANIFEST_STALE],
      });
    }
  });

  test("a registered worker that the build lacks fails closed; a present or an unregistered one passes", () => {
    const lacking = evaluateBundle(build(), SPLIT, null, LAZY_MODEL, true);
    expect(lacking).toEqual({ lines: [], problems: [WORKER_MISSING] });
    expect(
      evaluateBundle([...build(), asset("sw.js", 10, 10)], SPLIT, null, LAZY_MODEL, true).problems,
    ).toEqual([]);
    expect(evaluateBundle(build(), SPLIT, null, LAZY_MODEL, false).problems).toEqual([]);
  });

  test("bundleMain: a built chunk that registers /sw.js with no sw.js on disk exits 1 with the fixed message", () =>
    fixture(async (root) => {
      await disk(root, 'navigator.serviceWorker.register(`/sw.js`,{scope:"/"});\n', false);
      const result = await runGate(root);
      expect(result.code).toBe(1);
      expect(result.errors).toEqual([WORKER_MISSING]);
    }));

  test("bundleMain: with sw.js built it exits 0 and prints the worker line", () =>
    fixture(async (root) => {
      await disk(root, 'navigator.serviceWorker.register("/sw.js",{scope:"/"});\n', true);
      const result = await runGate(root);
      expect(result.code).toBe(0);
      expect(result.lines.at(-1)).toMatch(
        /^Worker: \d+ bytes raw \(limit 6300; \d+\.\d percent used\); \d+ bytes gzip \(limit 2900; \d+\.\d percent used\)$/u,
      );
    }));

  test("bundleMain: the registration module in the manifest means a worker is expected, however the call is written", () =>
    fixture(async (root) => {
      await disk(
        root,
        "const u = ['/sw', '.js'].join(''); navigator.serviceWorker.register(u);",
        false,
      );
      await writeFile(
        join(root, ".vite", "manifest.json"),
        manifest({
          "index.html": { file: "assets/index.js", isEntry: true },
          "src/sw/register.ts": { file: "assets/register.js", isDynamicEntry: true },
        }),
      );
      const result = await runGate(root);
      expect(result.code).toBe(1);
      expect(result.errors).toEqual([WORKER_MISSING]);
    }));

  test("bundleMain: a chunk that only mentions /sw.js (text, a different call) does not count as registering, and sw.js itself does not either", () =>
    fixture(async (root) => {
      await disk(root, 'console.log("fetch /sw.js yourself"); foo.register(1,"/sw.js");\n', false);
      expect((await runGate(root)).code).toBe(0);
      await writeFile(join(root, "sw.js"), 'navigator.serviceWorker.register("/sw.js");\n');
      expect((await runGate(root)).code).toBe(0);
    }));
});

const FARE = "src/features/fare/FareScreen.tsx";
/** An entry and Route and fare's chunk of the given size. */
const fareFiles = (raw: number, gzip: number) => [
  asset("assets/index.js", 100, 50),
  asset("assets/fare.js", raw, gzip),
];

test("planning#207 a new screen needs no line of its own: Route and fare is classified with the one per-screen limit, at it passes, one byte over fails by name", () => {
  const text = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [FARE] },
    [FARE]: { file: "assets/fare.js", isDynamicEntry: true },
  });
  const { raw, gzip } = PER_SCREEN_LIMIT;
  const at = evaluateBundle(fareFiles(raw, gzip), text, null);
  expect(at.problems).toEqual([]);
  expect(at.lines).toContain(`  assets/fare.js: ${raw} raw; ${gzip} gzip; lazy (fare/FareScreen)`);
  const over = `Lazy screen limit exceeded for fare/FareScreen: ${raw} raw / ${gzip} gzip bytes`;
  expect(evaluateBundle(fareFiles(raw + 1, gzip), text, null).problems).toEqual([over]);
  expect(evaluateBundle(fareFiles(raw, gzip + 1), text, null).problems).toEqual([over]);
});

/** The route-table build's files, with the table chunk at `routes` raw bytes. */
const tableFiles = (routes: number) => [
  asset("assets/index.js", 100, 50),
  asset("assets/routes.js", routes, 1000),
  asset("assets/icon.js", 200, 100),
  asset("assets/nearby.js", 10_000, 4000),
  asset("assets/fare.js", 5000, 2000),
];

describe("the route table (planning#207)", () => {
  const TABLE = "src/routes.tsx";
  /** The entry loads the route table; the table loads both screens and statically imports one icon chunk. */
  const tabled = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE] },
    [TABLE]: {
      file: "assets/routes.js",
      isDynamicEntry: true,
      imports: ["_icon.js"],
      dynamicImports: [SCREEN, FARE],
    },
    "_icon.js": { file: "assets/icon.js" },
    [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, imports: ["_icon.js"] },
    [FARE]: { file: "assets/fare.js", isDynamicEntry: true },
  });

  test("its closure counts in every screen's bucket and once in the total", () => {
    const report = evaluateBundle(tableFiles(3000), tabled);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "  assets/routes.js: 3000 raw; 1000 gzip; lazy (fare/FareScreen, nearby/Nearby)",
    );
    expect(report.lines).toContain(
      "  assets/icon.js: 200 raw; 100 gzip; lazy (fare/FareScreen, nearby/Nearby)",
    );
    // Nearby 10,000 + the table 3,000 + its icon 200; Route and fare 5,000 + 3,000 + 200.
    expect(lineOf(report.lines, "Lazy screen nearby/Nearby")).toContain("13200 bytes raw");
    expect(lineOf(report.lines, "Lazy screen fare/FareScreen")).toContain("8200 bytes raw");
    expect(lineOf(report.lines, "Total lazy")).toContain("18200 bytes raw");
  });

  test("a table that takes a screen over the per-screen limit fails that screen by name", () => {
    const over = PER_SCREEN_LIMIT.raw - 10_200 + 1;
    expect(evaluateBundle(tableFiles(over - 1), tabled).problems).toEqual([]);
    expect(evaluateBundle(tableFiles(over), tabled).problems).toEqual([SCREEN_OVER]);
  });

  test("a route table no screen loads with fails closed", () => {
    const lonely = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE] },
      [TABLE]: { file: "assets/routes.js", isDynamicEntry: true },
    });
    const files = [asset("assets/index.js", 100, 50), asset("assets/routes.js", 10, 10)];
    expect(evaluateBundle(files, lonely).problems).toEqual([unclassified(TABLE)]);
  });
});

/** The first-visit preload build's files, with the route table chunk at `routes`. */
const preloadFiles = (routes: Size) => [
  asset("assets/index.js", 100, 50),
  asset("assets/routes.js", routes.raw, routes.gzip),
  asset("assets/icon.js", 200, 100),
  asset("assets/nearby.js", 1000, 500),
];

describe("the first-visit preload (planning#207)", () => {
  /** The route table build, with an index.html that preloads the table and its icon chunk. */
  const html =
    '<script type="module" src="/assets/index.js"></script><link rel="modulepreload" crossorigin href="/assets/routes.js"><link rel="modulepreload" crossorigin href="/assets/icon.js">';
  const tabled = manifest({
    "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE_KEY] },
    [TABLE_KEY]: {
      file: "assets/routes.js",
      isDynamicEntry: true,
      imports: ["_icon.js"],
      dynamicImports: [SCREEN],
    },
    "_icon.js": { file: "assets/icon.js" },
    [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
  });
  const OVER = `First-visit preload limit exceeded: ${FIRST_VISIT_PRELOAD_LIMIT.raw} raw / ${FIRST_VISIT_PRELOAD_LIMIT.gzip} gzip bytes`;

  test("the files index.html preloads count in their own bucket, not in the first-visit JS", () => {
    const report = evaluateBundle(preloadFiles({ raw: 3000, gzip: 1000 }), tabled, html);
    expect(report.problems).toEqual([]);
    expect(report.lines).toContain(
      "First-visit preload: 3200 bytes raw (limit 6200; 51.6 percent used); 1100 bytes gzip (limit 3000; 36.7 percent used)",
    );
    expect(lineOf(report.lines, "First-visit JS")).toContain("100 bytes raw");
    // Without the preload links nothing is in the bucket.
    expect(
      lineOf(
        evaluateBundle(preloadFiles({ raw: 3000, gzip: 1000 }), tabled).lines,
        "First-visit preload",
      ),
    ).toContain("0 bytes raw");
  });

  test("at its limit the preload passes; one byte over, raw or gzip, fails that bucket alone", () => {
    const at = {
      raw: FIRST_VISIT_PRELOAD_LIMIT.raw - 200,
      gzip: FIRST_VISIT_PRELOAD_LIMIT.gzip - 100,
    };
    expect(evaluateBundle(preloadFiles(at), tabled, html).problems).toEqual([]);
    expect(evaluateBundle(preloadFiles({ ...at, raw: at.raw + 1 }), tabled, html).problems).toEqual(
      [OVER],
    );
    expect(
      evaluateBundle(preloadFiles({ ...at, gzip: at.gzip + 1 }), tabled, html).problems,
    ).toEqual([OVER]);
  });

  test("a preloaded file the build lacks fails closed; a preload of a first-visit file is not counted twice", () => {
    const missing = `${html}<link rel="modulepreload" href="/assets/gone.js">`;
    expect(evaluateBundle(preloadFiles({ raw: 10, gzip: 10 }), tabled, missing)).toEqual({
      lines: [],
      problems: [PRELOAD_MISSING],
    });
    const entry = `${html}<link rel="modulepreload" href="/assets/index.js">`;
    expect(
      lineOf(
        evaluateBundle(preloadFiles({ raw: 10, gzip: 10 }), tabled, entry).lines,
        "First-visit preload",
      ),
    ).toContain("210 bytes raw");
  });

  test("planning#244 the home screen's preloads, scripts and stylesheets, count in a first-visit bucket of their own and still in its screen bucket", () => {
    const home = `${html}<link rel="modulepreload" crossorigin href="/assets/nearby.js"><link rel="preload" as="style" crossorigin href="/assets/nearby.css"><link rel="preload" href="/assets/font.woff2" as="font" type="font/woff2" crossorigin>`;
    const styled = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE_KEY] },
      [TABLE_KEY]: {
        file: "assets/routes.js",
        isDynamicEntry: true,
        imports: ["_icon.js"],
        dynamicImports: [SCREEN],
      },
      "_icon.js": { file: "assets/icon.js" },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, css: ["assets/nearby.css"] },
    });
    const files = [
      ...preloadFiles({ raw: 3000, gzip: 1000 }),
      asset("assets/nearby.css", 400, 100),
    ];
    const report = evaluateBundle(files, styled, home);
    expect(report.problems).toEqual([]);
    expect(lineOf(report.lines, "First-visit preload")).toContain("3200 bytes raw");
    // The screen's script 1,000 and stylesheet 400; the font is not a JS or CSS file and is not listed.
    expect(lineOf(report.lines, "Home screen preload")).toMatch(
      /^Home screen preload: 1400 bytes raw .*; 600 bytes gzip /u,
    );
    expect(lineOf(report.lines, "Lazy screen nearby/Nearby")).toContain("4600 bytes raw");
    const over = [
      ...preloadFiles({ raw: 3000, gzip: 1000 }),
      asset("assets/nearby.css", HOME_PRELOAD_LIMIT.raw - 999, 100),
    ];
    expect(evaluateBundle(over, styled, home).problems).toContain(
      `Home screen preload limit exceeded: ${HOME_PRELOAD_LIMIT.raw} raw / ${HOME_PRELOAD_LIMIT.gzip} gzip bytes`,
    );
  });

  test("planning#244 (ADR-0037) the prerendered page's home screen stylesheet links count in the home screen preload as a style preload does; another screen's fails closed", () => {
    const fare = "src/features/fare/FareScreen.tsx";
    const styled = manifest({
      "index.html": {
        file: "assets/index.js",
        isEntry: true,
        css: ["assets/index.css"],
        dynamicImports: [TABLE_KEY],
      },
      [TABLE_KEY]: {
        file: "assets/routes.js",
        isDynamicEntry: true,
        imports: ["_icon.js"],
        dynamicImports: [SCREEN, fare],
      },
      "_icon.js": { file: "assets/icon.js" },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true, css: ["assets/nearby.css"] },
      [fare]: { file: "assets/fare.js", isDynamicEntry: true, css: ["assets/fare.css"] },
    });
    const files = [
      ...preloadFiles({ raw: 3000, gzip: 1000 }),
      asset("assets/index.css", 700, 300),
      asset("assets/nearby.css", 400, 100),
      asset("assets/fare.js", 500, 200),
      asset("assets/fare.css", 300, 100),
    ];
    // The entry's own stylesheet link is first-visit CSS, never counted again as a preload.
    const linked = `${html}<link rel="stylesheet" crossorigin href="/assets/index.css"><link rel="modulepreload" crossorigin href="/assets/nearby.js"><link rel="stylesheet" crossorigin href="/assets/nearby.css">`;
    const report = evaluateBundle(files, styled, linked);
    expect(report.problems).toEqual([]);
    expect(lineOf(report.lines, "Home screen preload")).toMatch(
      /^Home screen preload: 1400 bytes raw .*; 600 bytes gzip /u,
    );
    expect(lineOf(report.lines, "First-visit CSS")).toContain("700 bytes raw");
    const foreign = `${linked}<link rel="stylesheet" crossorigin href="/assets/fare.css">`;
    expect(evaluateBundle(files, styled, foreign)).toEqual({
      lines: [],
      problems: [PRELOAD_OUTSIDE],
    });
  });

  test("planning#244 htmlPreloads lists module preloads, script or style preloads and stylesheet links, never a font", () => {
    expect(
      htmlPreloads(
        '<link rel="modulepreload" href="/a.js"><link rel="preload" as="style" href="/b.css"><link rel="preload" as="script" href="/c.js"><link rel="preload" href="/d.woff2" as="font"><link rel="stylesheet" href="/e.css">',
      ),
    ).toEqual(["a.js", "b.css", "c.js", "e.css"]);
  });

  test("planning#244 a style preload of a stylesheet outside the route table and the home screen fails closed", () => {
    const fare = "src/features/fare/FareScreen.tsx";
    const twoScreens = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE_KEY] },
      [TABLE_KEY]: {
        file: "assets/routes.js",
        isDynamicEntry: true,
        imports: ["_icon.js"],
        dynamicImports: [SCREEN, fare],
      },
      "_icon.js": { file: "assets/icon.js" },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
      [fare]: { file: "assets/fare.js", isDynamicEntry: true, css: ["assets/fare.css"] },
    });
    const files = [
      ...preloadFiles({ raw: 3000, gzip: 1000 }),
      asset("assets/fare.js", 500, 200),
      asset("assets/fare.css", 300, 100),
    ];
    const foreign = `${html}<link rel="preload" as="style" crossorigin href="/assets/fare.css">`;
    expect(evaluateBundle(files, twoScreens, foreign)).toEqual({
      lines: [],
      problems: [PRELOAD_OUTSIDE],
    });
  });

  test("planning#244 a preload of a lazy file outside the route table and the home screen fails closed", () => {
    const fare = "src/features/fare/FareScreen.tsx";
    const twoScreens = manifest({
      "index.html": { file: "assets/index.js", isEntry: true, dynamicImports: [TABLE_KEY] },
      [TABLE_KEY]: {
        file: "assets/routes.js",
        isDynamicEntry: true,
        imports: ["_icon.js"],
        dynamicImports: [SCREEN, fare],
      },
      "_icon.js": { file: "assets/icon.js" },
      [SCREEN]: { file: "assets/nearby.js", isDynamicEntry: true },
      [fare]: { file: "assets/fare.js", isDynamicEntry: true },
    });
    const files = [...preloadFiles({ raw: 3000, gzip: 1000 }), asset("assets/fare.js", 500, 200)];
    const other = `${html}<link rel="modulepreload" crossorigin href="/assets/fare.js">`;
    expect(evaluateBundle(files, twoScreens, other)).toEqual({
      lines: [],
      problems: [PRELOAD_OUTSIDE],
    });
  });
});
