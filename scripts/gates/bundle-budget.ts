import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * First-visit JS limits: every JS file of the first visit (the entry chunk, the chunks it imports statically and
 * the public head script). These are the numbers METRO-12 set for the whole build, unchanged since METRO-104
 * (ADR-0020); METRO-116 (ADR-0023) only stops CSS from counting against them.
 */
export const FIRST_VISIT_JS_BUDGET = { raw: 250_000, gzip: 80_000 } as const;

/**
 * First-visit CSS limits (METRO-116, ADR-0023), sized from the measured 14,141 raw / 3,975 gzip with about 40
 * percent raw and 50 percent gzip margin. The owner confirms them in the PR.
 */
export const FIRST_VISIT_CSS_BUDGET = { raw: 20_000, gzip: 6_000 } as const;

/**
 * The first-visit preload (planning#207): the files `index.html` links as `<link rel="modulepreload">` beyond the
 * first-visit set, today the route table chunk and its static imports. They download on every first visit, beside the
 * entry, so they have a bucket of their own instead of hiding among the lazy files; they are not folded into the
 * first-visit JS limit. Measured 4,712 raw / 2,259 gzip on the planning#207 branch (`routes-*.js` and `station-*.js`);
 * the limit is that plus 30 percent, rounded up to the next hundred. Each new route grows it (about 150 to 500 raw
 * bytes: its entry in the table and its screen's preload list).
 */
export const FIRST_VISIT_PRELOAD_LIMIT = { raw: 6_200, gzip: 3_000 } as const;

/** One fixed message when `index.html` preloads a file the build lacks. */
export const PRELOAD_MISSING = "index.html preloads a file that is not in the build";

/**
 * One limit for every lazy screen (planning#207, ADR-0020 amendment). A screen is a chunk the route table
 * (`src/routes.tsx`) lists in its `dynamicImports`: exactly the screens its loaders import. Each screen counts its
 * chunk, its CSS and its full static `imports` closure, chunks it shares with other roots included (ADR-0029), plus
 * the route table's closure, which loads before any screen. The largest screen, Nearby, measured 83,743 raw / 28,172
 * gzip on the planning#207 branch (its route table included); the limit is that plus 30 percent, rounded up to the
 * next hundred. A new screen needs no line of its own; it raises only the total lazy ceiling, by its measured need.
 */
export const PER_SCREEN_LIMIT = { raw: 108_900, gzip: 36_700 } as const;

/**
 * The app's route table (planning#207): a lazy chunk the built HTML preloads and the entry imports before the first
 * render. Its `dynamicImports` are the screens, and its closure counts in every screen's bucket. A lookalike key
 * matches nothing; a table no screen loads with fails closed as unclassified, as does any other dynamic chunk.
 */
const ROUTE_TABLE_ROOT = /^src\/routes\.tsx$/u;

/**
 * The deferred shell (ADR-0029): shell parts loaded after first paint, counted as the union of the static
 * closures of the deferred shell roots below. Measured 20,061 raw / 8,979 gzip at 287f3a8, plus the rev-10 section
 * nav measured lazy on a trial build (4,815 / 1,642): 24,876 / 10,621. 32,000 / 14,000 left 29 percent raw
 * and 32 percent gzip. planning#197 adds the Google base map to the Maps adapter chunk (`maps-*.js`, 5,241 / 2,548 to
 * 9,488 / 4,161, all of the shell's growth): measured 35,714 / 15,396 with it on 481403e, so the limit is that
 * measured value rounded up to the next hundred, 35,800 / 15,400 (ADR-0020 amendment 2026-12-14). planning#230 moves
 * the camera at once for Show whole line under reduced motion (`fitBounds` may animate): 36,159 / 15,577 measured,
 * +445 / +181 on the 35,714 / 15,396 above, so the limit is 36,200 / 15,600, rounded up to the next hundred by the CTO
 * ruling on planning#230 (reduced motion is accessibility, never cut; ADR-0029 amendment 2026-12-14, planning#230).
 */
export const DEFERRED_SHELL_LIMIT = { raw: 36_200, gzip: 15_600 } as const;

/**
 * The map layer (planning#177, ADR-0029 amendment 2026-12-13, ADR-0030): the shell's one map, loaded lazily once and
 * kept across routes, in a bucket of its own so its growth (the Google base map of planning#156) shows on its own.
 * It counts the full static closure of `MAP_LAYER_ROOT`, shared chunks included. Measured 21,779 raw /
 * 8,143 gzip on the planning#177 branch (its JS and CSS, the shared button CSS and the station dataset chunk it shares
 * with Nearby and the Maps adapter); the limit is that plus 30 percent, rounded up to the next hundred. planning#197
 * (the marks over the Google base map) measures 28,370 / 10,899 on 481403e: the raw fits 28,400, which stays; the
 * gzip limit is the measured value rounded up to the next hundred, 10,900 (ADR-0020 amendment 2026-12-14). planning#238
 * (WCAG 2.4.11: the base map stays hidden, and out of the tab order, until the line map is its overlay) measures
 * 28,445 / 10,906, +80 / +27 on 28,365 / 10,879 at 9984ee9; both are over, so the limit is the measured value rounded
 * up to the next hundred, 28,500 / 11,000 (ADR-0029 amendment 2026-12-15).
 */
export const MAP_LAYER_LIMIT = { raw: 28_500, gzip: 11_000 } as const;

/** The map layer's lazy root, by manifest key. A lookalike key matches nothing and fails closed. */
const MAP_LAYER_ROOT = /^src\/shell\/map\/MapLayer\.tsx$/u;

/**
 * The command palette (planning#195, ADR-0029 amendment 2026-12-14, ADR-0034): its trigger, loaded after first paint,
 * and the dialog, loaded on its first opening, in a bucket of their own like the map layer, because the deferred shell
 * has no room left; the first visit keeps only the shortcut handler. It counts the full static closure of
 * `PALETTE_ROOTS`, shared chunks included. Measured 24,272 raw / 9,825 gzip on the planning#195 branch after its review (the
 * dialog's and the trigger's JS and CSS, the palette copy chunk, the station dataset and the chunks it shares); the
 * limit is the next hundred above that, 24,300 / 9,900 (no headroom beyond rounding: the CTO ruling for planning#195).
 */
export const PALETTE_LIMIT = { raw: 24_300, gzip: 9_900 } as const;

/** The palette's lazy roots, by exact manifest key. A lookalike key matches nothing and fails closed. */
const PALETTE_ROOTS: readonly RegExp[] = [
  /^src\/shell\/palette\/CommandPalette\.tsx$/u,
  /^src\/shell\/palette\/PaletteTrigger\.tsx$/u,
];

/**
 * One ceiling on every lazy file, each counted once however many buckets count it (ADR-0029); the worker has
 * its own bucket and is not in it. Measured 108,045 raw / 33,028 gzip at 287f3a8, plus the lazy nav: 112,860 /
 * 34,670. 147,000 / 45,000 leaves 30 percent of each. A new screen raises it by that screen's measured need in
 * the PR that adds the screen, with the owner's approval: a one-number change, the only budget edit a screen makes
 * (planning#207, ADR-0020 amendment). Settings (planning#193): total lazy 125,045 / 41,552 at 4f44801, 137,678 / 45,925
 * with the screen; the ceiling rises by that 12,633 / 4,373, rounded up to the next hundred.
 * Route and fare (planning#190): total lazy 137,810 / 45,983 at ba3c4c9, 159,451 / 54,772 with the screen; the
 * ceiling rises by that 21,641 / 8,789, rounded up to the next hundred.
 * Station detail (planning#194): total lazy 159,620 / 54,847 at 61b3532, 174,676 / 61,805 with the screen; the
 * ceiling rises by that 15,056 / 6,958, rounded up to the next hundred.
 * The Google base map (planning#197): total lazy 187,786 / 67,302 with it on 481403e; the raw fits 196,500, which
 * stays; the gzip ceiling is the measured value rounded up to the next hundred, 67,400.
 * Reduced-motion fit (planning#230, same CTO ruling): total lazy 188,231 / 67,481 measured with it, +445 / +179 on
 * the 187,786 / 67,302 above; the raw fits 196,500, which stays; the gzip ceiling is 67,500, rounded up to the next
 * hundred.
 * Line (planning#192, CTO ruling): total lazy 188,231 / 67,481 at 8133efd; 195,617 / 71,072 with the screen and the
 * shell's arrival-focus fix for overlapping route loads with its bounded stylesheet wait (planning#192 review); the
 * raw fits 196,500, which stays; the gzip ceiling is the measured value rounded up to the next hundred, 71,100.
 * Scrubber and fare map (planning#191, CTO ruling): total lazy 195,617 / 71,072 at fa3b4c4; 213,569 / 76,563 with
 * them and their review fixes; both are over, so both ceilings are the measured values rounded up to the next
 * hundred, 213,600 / 76,600.
 * Command palette (planning#195, CTO ruling): total lazy 212,305 / 76,181 at 58bb540; 232,497 / 83,525 with the
 * palette's trigger and dialog; the ceiling is the measured value rounded up to the next hundred, 232,500 / 83,600 (after the planning#195 review fixes).
 * Focus not obscured by the base map (planning#238, WCAG 2.4.11): total lazy 232,497 / 83,525 at 9984ee9; 232,577 /
 * 83,545 with the fix; the raw ceiling is the measured value rounded up to the next hundred, 232,600; the gzip fits
 * 83,600, which stays.
 */
export const TOTAL_LAZY_CEILING = { raw: 232_600, gzip: 83_600 } as const;

/**
 * Lazy roots that are not screens, by manifest key: the reveal helper, the Maps adapter chunk (its loader and
 * Google-facing services, loaded on the first request; the map layer has its own bucket, ADR-0030), the service
 * worker registration, web-vitals, the vitals sender loaded beside it (planning#185) and any top-level module of
 * `src/shell/` (the section nav and the other rev-10 shell parts). The web-vitals key is
 * `../../node_modules/.bun/web-vitals@<version>/node_modules/web-vitals/dist/web-vitals.js` under Vite 8 with
 * Bun's isolated install; the pattern ignores the version and any directory layout before `web-vitals/dist`. A
 * key in another format matches nothing, so the chunk is unclassified and fails closed.
 */
const DEFERRED_SHELL_ROOTS: readonly RegExp[] = [
  /^src\/theme\/reveal\.ts$/u,
  /^src\/adapters\/maps\/index\.ts$/u,
  /^src\/sw\/register\.ts$/u,
  /^src\/vitals-report\.ts$/u,
  /^src\/shell\/[A-Za-z][\w-]*\.tsx?$/u,
  /(?:^|\/)node_modules\/(?:.+\/)?web-vitals\/dist\/web-vitals\.js$/u,
];

/** Which lazy roots exist. Tests pass their own; the gate uses `LAZY_MODEL`. */
export interface LazyModel {
  readonly routeTableRoot: RegExp;
  readonly shellRoots: readonly RegExp[];
  readonly mapLayerRoot: RegExp;
  readonly paletteRoots: readonly RegExp[];
}
export const LAZY_MODEL: LazyModel = {
  routeTableRoot: ROUTE_TABLE_ROOT,
  shellRoots: DEFERRED_SHELL_ROOTS,
  mapLayerRoot: MAP_LAYER_ROOT,
  paletteRoots: PALETTE_ROOTS,
};

/** Fixed prefix; the keys of the unclassified chunks follow, in manifest order. */
export const UNCLASSIFIED_PREFIX =
  "Unclassified lazy chunk, not reached from a screen the route table loads, the route table or a deferred shell root (ADR-0029): ";

/** Fixed prefix; the `src/features/` keys a deferred shell root statically reaches follow, in manifest order. */
export const SHELL_SCREEN_PREFIX =
  "A deferred shell root statically imports a screen module under src/features/ (ADR-0029): ";

/**
 * Classic scripts that `index.html` loads from `apps/web/public/` by their own name (METRO-105, ADR-0021).
 * Vite copies them unhashed and leaves them out of the manifest, but they are on the first-visit path, so they
 * count toward the first-visit total and are not orphans. One that `index.html` loads but the build lacks fails
 * the gate (`HEAD_SCRIPT_MISSING`); one that nothing references and that is absent is simply not counted.
 */
export const HEAD_SCRIPTS = ["theme-boot.js"] as const;

/** One fixed message when `index.html` loads a head script that is not in the build. */
export const HEAD_SCRIPT_MISSING =
  "A script that index.html loads from public/ is missing from the build";

/**
 * The offline shell worker, written beside `index.html` by `scripts/build/sw-plugin.ts` (METRO-106, ADR-0024). Like the
 * head scripts it is an exact-name file from outside the Vite manifest, so it is not an orphan; unlike them it is
 * never on the first-visit path (the page registers it after load and idle). It has its own bucket and limit.
 * One that nothing built is simply not counted; one the app registers but the build lacks fails closed
 * (`WORKER_MISSING`).
 */
export const WORKER_SCRIPTS = ["sw.js"] as const;

/** The worker bucket: sized from the measured 3,824 raw / 1,730 gzip with about 55 percent raw margin. */
export const WORKER_LIMIT = { raw: 6_000, gzip: 2_800 } as const;

/** One fixed message when the built app registers `/sw.js` but the build has no such file. */
export const WORKER_MISSING = "The app registers /sw.js but the build has no sw.js";

/** The registration call the app makes, as it appears in a minified chunk. */
export const WORKER_REGISTRATION_MODULE = '"src/sw/register.ts"';
export const WORKER_REGISTRATION = /register\(\s*[`"']\/sw\.js[`"']/u;

export const MANIFEST_PATH = ".vite/manifest.json";
/** One fixed message for every way the first-visit set cannot be computed. */
export const MANIFEST_FAILURE =
  "First-visit set cannot be computed: .vite/manifest.json is missing, unparsable, has no index.html entry, or names a file that is not built";

/** One fixed message when a built JS/CSS file is missing from the manifest (an orphan or a stale manifest). */
export const MANIFEST_STALE =
  "Bundle manifest is stale: a built JS or CSS file is not listed in .vite/manifest.json";

export interface Asset {
  /** Path relative to the build root, with forward slashes. */
  readonly path: string;
  readonly raw: number;
  readonly gzip: number;
}

export async function collectAssets(root: string): Promise<Asset[]> {
  const assets: Asset[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.(js|css)$/u.test(entry.name)) {
        const bytes = await readFile(path);
        assets.push({
          path: relative(root, path).replaceAll("\\", "/"),
          raw: bytes.length,
          gzip: gzipSync(bytes).length,
        });
      }
    }
  };
  await walk(root);
  assets.sort((a, b) => b.raw - a.raw || a.path.localeCompare(b.path));
  return assets;
}

interface Chunk {
  readonly file: string;
  readonly imports: readonly string[];
  readonly css: readonly string[];
  readonly dynamicImports: readonly string[];
  readonly isEntry: boolean;
}
export type Manifest = ReadonlyMap<string, Chunk>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Absent is an empty list; anything but an array of strings is null. */
function strings(value: unknown): readonly string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return null;
  const items: unknown[] = value;
  return items.every((item): item is string => typeof item === "string") ? items : null;
}

/** Vite's `.vite/manifest.json` (Context7-verified, Vite 8). Null when missing or not the expected shape. */
export function parseManifest(text: string | null): Manifest | null {
  if (text === null) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const manifest = new Map<string, Chunk>();
  for (const [key, value] of Object.entries(data)) {
    if (!isRecord(value)) return null;
    const file = value["file"];
    const imports = strings(value["imports"]);
    const css = strings(value["css"]);
    const dynamicImports = strings(value["dynamicImports"]);
    if (typeof file !== "string" || imports === null || css === null || dynamicImports === null)
      return null;
    manifest.set(key, { file, imports, css, dynamicImports, isEntry: value["isEntry"] === true });
  }
  return manifest;
}

/**
 * Files of the first visit: the `index.html` entry, the transitive closure of its static `imports` and the
 * `css` of each, each file once. `dynamicImports` are never followed. A visited set makes an import cycle
 * terminate. Null when there is no entry or an import names a key the manifest lacks.
 */
export function firstVisitFiles(manifest: Manifest): ReadonlySet<string> | null {
  const entry = manifest.get("index.html");
  if (entry?.isEntry !== true) return null;
  const files = new Set<string>();
  const seen = new Set<string>(["index.html"]);
  const pending: Chunk[] = [entry];
  for (let chunk = pending.pop(); chunk !== undefined; chunk = pending.pop()) {
    files.add(chunk.file);
    for (const file of chunk.css) files.add(file);
    for (const key of chunk.imports) {
      if (seen.has(key)) continue;
      seen.add(key);
      const next = manifest.get(key);
      if (next === undefined) return null;
      pending.push(next);
    }
  }
  return files;
}

/**
 * The files `index.html` links as `<link rel="modulepreload">`, by path relative to the build root. The route table
 * preload (planning#207, `scripts/build/route-table-preload.ts`) puts its chunks there; Vite's own links for the
 * entry's static imports are there too when it writes them.
 */
export function htmlPreloads(indexHtml: string | null): string[] {
  const links = indexHtml?.match(/<link\b[^>]*>/gu) ?? [];
  return links
    .filter((link) => /\brel="modulepreload"/u.test(link))
    .map((link) => /\bhref="\/([^"]+)"/u.exec(link)?.[1] ?? "")
    .filter((file) => file !== "");
}

export interface BudgetReport {
  readonly lines: string[];
  readonly problems: string[];
}

const SHELL = "deferred-shell";
const MAP_LAYER = "map-layer";
const PALETTE = "palette";
const isCode = (file: string) => /\.(js|css)$/u.test(file);

const total = (assets: readonly Asset[]) => ({
  raw: assets.reduce((sum, asset) => sum + asset.raw, 0),
  gzip: assets.reduce((sum, asset) => sum + asset.gzip, 0),
});

/** A screen's bucket name: its key under `src/features/`, without the extension (`nearby/Nearby`). */
const screenName = (key: string) => key.replace(/^src\/features\//u, "").replace(/\.tsx?$/u, "");

/**
 * Buckets of each lazy JS/CSS file: the screens, the deferred shell and the map layer whose roots reach it. Each
 * root counts its own file, its CSS and the full static `imports` closure below it, minus first-visit files, so a
 * chunk two roots import counts in both (ADR-0029). A screen also counts the route table's closure (planning#207). Chunks no root reaches are returned as keys, unless the key
 * is CSS-only and its stylesheet is already counted in a bucket (the key Vite emits for a stylesheet two roots
 * list). So are
 * `src/features/` keys a shell root (deferred shell, map layer or palette) reaches: a screen hidden in the shell.
 * `dynamicImports` are never followed: a dynamic entry is a root or it is unclassified.
 */
function classifyLazy(manifest: Manifest, first: ReadonlySet<string>, model: LazyModel) {
  const buckets = new Map<string, Set<string>>();
  const reached = new Set<string>();
  const shellReached = new Set<string>();
  const table = [...manifest.keys()].filter((key) => model.routeTableRoot.test(key));
  const screens: string[] = [];
  for (const root of manifest.keys()) {
    const screen = table.some((key) => manifest.get(key)?.dynamicImports.includes(root) === true);
    if (screen) screens.push(screenName(root));
    const bucket = screen
      ? screenName(root)
      : model.shellRoots.some((rule) => rule.test(root))
        ? SHELL
        : model.mapLayerRoot.test(root)
          ? MAP_LAYER
          : model.paletteRoots.some((rule) => rule.test(root))
            ? PALETTE
            : null;
    if (bucket === null) continue;
    const starts = screen ? [root, ...table] : [root];
    const seen = new Set<string>(starts);
    const pending = [...starts];
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      const chunk = manifest.get(key);
      if (chunk === undefined) continue;
      reached.add(key);
      if (bucket === SHELL || bucket === MAP_LAYER || bucket === PALETTE) shellReached.add(key);
      for (const file of [chunk.file, ...chunk.css]) {
        if (!isCode(file) || first.has(file)) continue;
        buckets.set(file, (buckets.get(file) ?? new Set<string>()).add(bucket));
      }
      for (const next of chunk.imports) {
        if (seen.has(next)) continue;
        seen.add(next);
        pending.push(next);
      }
    }
  }
  const unclassified = [...manifest]
    .filter(
      ([key, chunk]) =>
        !reached.has(key) &&
        // A CSS-only key whose stylesheet a root already lists is counted there; any other unreached key fails.
        !(chunk.file.endsWith(".css") && buckets.has(chunk.file)) &&
        [chunk.file, ...chunk.css].some((f) => isCode(f) && !first.has(f)),
    )
    .map(([key]) => key);
  const shellScreens = [...manifest.keys()].filter(
    (key) => shellReached.has(key) && key.startsWith("src/features/"),
  );
  screens.sort((a, b) => a.localeCompare(b));
  return { buckets, unclassified, shellScreens, screens };
}

/** The buckets that count a lazy file, sorted, for its listing label. */
function bucketNames(names: ReadonlySet<string> = new Set()): string {
  const list = [...names];
  list.sort((a, b) => a.localeCompare(b));
  return list.join(", ");
}

const percent = (used: number, limit: number) => ((used * 100) / limit).toFixed(1);

interface Size {
  readonly raw: number;
  readonly gzip: number;
}

/** One line per bucket: raw and gzip use against that bucket's limits. */
const bucketLine = (label: string, noun: string, used: Size, limit: Size) =>
  `${label}: ${used.raw} bytes raw (${noun} ${limit.raw}; ${percent(used.raw, limit.raw)} percent used); ${used.gzip} bytes gzip (${noun} ${limit.gzip}; ${percent(used.gzip, limit.gzip)} percent used)`;

export function evaluateBundle(
  assets: readonly Asset[],
  manifestText: string | null,
  indexHtml: string | null = null,
  model: LazyModel = LAZY_MODEL,
  registersWorker = false,
): BudgetReport {
  if (total(assets).raw === 0)
    return { lines: [], problems: ["No production JS/CSS artifacts found"] };
  const manifest = parseManifest(manifestText);
  const chunks = manifest === null ? null : firstVisitFiles(manifest);
  const onDisk = new Set(assets.map((asset) => asset.path));
  const heads = HEAD_SCRIPTS.filter((script) => onDisk.has(script));
  if (HEAD_SCRIPTS.some((script) => !onDisk.has(script) && indexHtml?.includes(`src="/${script}"`)))
    return { lines: [], problems: [HEAD_SCRIPT_MISSING] };
  const workers = WORKER_SCRIPTS.filter((script) => onDisk.has(script));
  if (registersWorker && workers.length === 0) return { lines: [], problems: [WORKER_MISSING] };
  const files = chunks === null ? null : new Set([...chunks, ...heads]);
  if (manifest === null || files === null || [...files].some((file) => !onDisk.has(file)))
    return { lines: [], problems: [MANIFEST_FAILURE] };
  const preloaded = new Set(htmlPreloads(indexHtml).filter((file) => !files.has(file)));
  if ([...preloaded].some((file) => !onDisk.has(file)))
    return { lines: [], problems: [PRELOAD_MISSING] };
  // Every emitted file must be known to the manifest, as a chunk `file` or in a `css` list.
  const listed = new Set<string>([...heads, ...workers]);
  for (const chunk of manifest.values()) {
    listed.add(chunk.file);
    for (const file of chunk.css) listed.add(file);
  }
  if (assets.some((asset) => !listed.has(asset.path)))
    return { lines: [], problems: [MANIFEST_STALE] };
  // Fail closed: a lazy chunk no screen or deferred shell root reaches has no limit, so it cannot pass.
  const { buckets, unclassified, shellScreens, screens } = classifyLazy(manifest, files, model);
  if (unclassified.length > 0)
    return { lines: [], problems: [UNCLASSIFIED_PREFIX + unclassified.join(", ")] };
  // Fail closed: a deferred shell root must not carry a screen into the shell bucket.
  if (shellScreens.length > 0)
    return { lines: [], problems: [SHELL_SCREEN_PREFIX + shellScreens.join(", ")] };

  const sorted = [...assets];
  sorted.sort((a, b) => b.raw - a.raw || a.path.localeCompare(b.path));
  const lines = ["Production JS/CSS files, largest first (raw / gzip bytes):"];
  for (const { path, raw, gzip } of sorted) {
    const kind = files.has(path)
      ? "first-visit"
      : workers.some((worker) => worker === path)
        ? "worker"
        : `lazy (${bucketNames(buckets.get(path))})`;
    lines.push(`  ${path}: ${raw} raw; ${gzip} gzip; ${kind}`);
  }
  const first = assets.filter((asset) => files.has(asset.path));
  const js = total(first.filter((asset) => asset.path.endsWith(".js")));
  const css = total(first.filter((asset) => asset.path.endsWith(".css")));
  lines.push(
    `First-visit JS: ${js.raw} bytes raw; ${js.gzip} bytes gzip (budget ${FIRST_VISIT_JS_BUDGET.raw} / ${FIRST_VISIT_JS_BUDGET.gzip})`,
    `First-visit CSS: ${css.raw} bytes raw; ${css.gzip} bytes gzip (budget ${FIRST_VISIT_CSS_BUDGET.raw} / ${FIRST_VISIT_CSS_BUDGET.gzip})`,
  );
  const problems: string[] = [];
  if (js.raw > FIRST_VISIT_JS_BUDGET.raw || js.gzip > FIRST_VISIT_JS_BUDGET.gzip)
    problems.push(
      `Bundle budget exceeded for the first visit JS: ${FIRST_VISIT_JS_BUDGET.raw} raw / ${FIRST_VISIT_JS_BUDGET.gzip} gzip bytes`,
    );
  if (css.raw > FIRST_VISIT_CSS_BUDGET.raw || css.gzip > FIRST_VISIT_CSS_BUDGET.gzip)
    problems.push(
      `Bundle budget exceeded for the first visit CSS: ${FIRST_VISIT_CSS_BUDGET.raw} raw / ${FIRST_VISIT_CSS_BUDGET.gzip} gzip bytes`,
    );
  const preload = total(assets.filter((asset) => preloaded.has(asset.path)));
  lines.push(bucketLine("First-visit preload", "limit", preload, FIRST_VISIT_PRELOAD_LIMIT));
  if (preload.raw > FIRST_VISIT_PRELOAD_LIMIT.raw || preload.gzip > FIRST_VISIT_PRELOAD_LIMIT.gzip)
    problems.push(
      `First-visit preload limit exceeded: ${FIRST_VISIT_PRELOAD_LIMIT.raw} raw / ${FIRST_VISIT_PRELOAD_LIMIT.gzip} gzip bytes`,
    );
  const usedBy = (name: string) =>
    total(sorted.filter((asset) => buckets.get(asset.path)?.has(name) === true));
  for (const name of screens) {
    const used = usedBy(name);
    lines.push(bucketLine(`Lazy screen ${name}`, "limit", used, PER_SCREEN_LIMIT));
    if (used.raw > PER_SCREEN_LIMIT.raw || used.gzip > PER_SCREEN_LIMIT.gzip)
      problems.push(
        `Lazy screen limit exceeded for ${name}: ${PER_SCREEN_LIMIT.raw} raw / ${PER_SCREEN_LIMIT.gzip} gzip bytes`,
      );
  }
  const shell = usedBy(SHELL);
  lines.push(bucketLine("Deferred shell", "limit", shell, DEFERRED_SHELL_LIMIT));
  if (shell.raw > DEFERRED_SHELL_LIMIT.raw || shell.gzip > DEFERRED_SHELL_LIMIT.gzip)
    problems.push(
      `Deferred shell limit exceeded: ${DEFERRED_SHELL_LIMIT.raw} raw / ${DEFERRED_SHELL_LIMIT.gzip} gzip bytes`,
    );
  const layer = usedBy(MAP_LAYER);
  lines.push(bucketLine("Map layer", "limit", layer, MAP_LAYER_LIMIT));
  if (layer.raw > MAP_LAYER_LIMIT.raw || layer.gzip > MAP_LAYER_LIMIT.gzip)
    problems.push(
      `Map layer limit exceeded: ${MAP_LAYER_LIMIT.raw} raw / ${MAP_LAYER_LIMIT.gzip} gzip bytes`,
    );
  const palette = usedBy(PALETTE);
  lines.push(bucketLine("Palette", "limit", palette, PALETTE_LIMIT));
  if (palette.raw > PALETTE_LIMIT.raw || palette.gzip > PALETTE_LIMIT.gzip)
    problems.push(
      `Palette limit exceeded: ${PALETTE_LIMIT.raw} raw / ${PALETTE_LIMIT.gzip} gzip bytes`,
    );
  const lazy = total(sorted.filter((asset) => buckets.has(asset.path)));
  lines.push(bucketLine("Total lazy", "ceiling", lazy, TOTAL_LAZY_CEILING));
  if (lazy.raw > TOTAL_LAZY_CEILING.raw || lazy.gzip > TOTAL_LAZY_CEILING.gzip)
    problems.push(
      `Total lazy ceiling exceeded: ${TOTAL_LAZY_CEILING.raw} raw / ${TOTAL_LAZY_CEILING.gzip} gzip bytes`,
    );
  if (workers.length > 0) {
    const worker = total(sorted.filter((asset) => workers.some((name) => name === asset.path)));
    lines.push(bucketLine("Worker", "limit", worker, WORKER_LIMIT));
    if (worker.raw > WORKER_LIMIT.raw || worker.gzip > WORKER_LIMIT.gzip)
      problems.push(
        `Worker limit exceeded: ${WORKER_LIMIT.raw} raw / ${WORKER_LIMIT.gzip} gzip bytes`,
      );
  }
  return { lines, problems };
}

export async function bundleMain(args: readonly string[]): Promise<number> {
  const root = resolve(args[0] ?? "apps/web/dist/client");
  const manifest = await readFile(join(root, MANIFEST_PATH), "utf8").catch(() => null);
  const indexHtml = await readFile(join(root, "index.html"), "utf8").catch(() => null);
  const assets = await collectAssets(root);
  // The app registers the worker if any built chunk (not the worker itself) makes the registration call.
  const scripts = assets.filter(
    (asset) => asset.path.endsWith(".js") && !WORKER_SCRIPTS.some((name) => name === asset.path),
  );
  const sources = await Promise.all(
    scripts.map(async (asset) => readFile(join(root, asset.path), "utf8")),
  );
  // Fail closed: the registration module being built at all means the app registers a worker, however the
  // minifier wrote the call, so a text match is only the second signal.
  const registersWorker =
    (manifest?.includes(WORKER_REGISTRATION_MODULE) ?? false) ||
    sources.some((source) => WORKER_REGISTRATION.test(source));
  const report = evaluateBundle(assets, manifest, indexHtml, LAZY_MODEL, registersWorker);
  for (const line of report.lines) console.log(line);
  for (const problem of report.problems) console.error(problem);
  return report.problems.length === 0 ? 0 : 1;
}
