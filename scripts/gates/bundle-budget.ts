import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * Limits (ADR-0035, planning#240). A limit changes only through an ADR that names the performance reason; cut bytes
 * first (`CUT_BYTES_FIRST`). The first-visit limits are not raised: the measured Slow 4G LCP (5,788 ms) already misses
 * the 2,500 ms target, so no raise has a performance basis. The other limits are headroom only: the measured size at
 * 3e480e8 plus 15 percent, rounded up to the next hundred.
 *
 * First-visit JS: every JS file of the first visit (the entry chunk, the chunks it imports statically and the public
 * head script). Measured 249,239 raw / 79,384 gzip; kept at 250,000 / 80,000 (CTO ruling on planning#240).
 */
export const FIRST_VISIT_JS_BUDGET = { raw: 250_000, gzip: 80_000 } as const;

/** First-visit CSS (ADR-0023): measured 19,835 / 5,084; it fits, so the limit is kept (ADR-0035). */
export const FIRST_VISIT_CSS_BUDGET = { raw: 20_000, gzip: 6_000 } as const;

/**
 * The first-visit preload (planning#207): the files `index.html` links as `<link rel="modulepreload">` beyond the
 * first-visit set that belong to the route table's static closure. They download on every first visit, beside the
 * entry, so they have a bucket of their own instead of hiding among the lazy files; they are not folded into the
 * first-visit JS limit. Measured 5,948 / 2,802; it fits, so the limit is kept (ADR-0035). Each new
 * route grows it (about 150 to 500 raw bytes: its entry in the table and its screen's preload list).
 *
 * planning#244 (ADR-0036): the home screen's preloads have their own first-visit bucket, `HOME_PRELOAD_LIMIT`.
 */
export const FIRST_VISIT_PRELOAD_LIMIT = { raw: 6_200, gzip: 3_000 } as const;

/**
 * The home screen preload (planning#244, ADR-0036): the files `index.html` preloads, as `modulepreload` or as
 * `preload` of a script or stylesheet, or links as a stylesheet (the prerendered `/` links the home screen's
 * stylesheets, ADR-0037), that belong to the home screen (`HOME_SCREEN`) and not to the route table. They
 * download on every first visit to `/`, so they have a first-visit bucket of their own; they
 * also still count in the home screen's lazy bucket. Another route's page (planning#300) preloads its own screen
 * instead, which counts in that screen's lazy bucket, the limit on its deep link. A preload of neither fails closed (`PRELOAD_OUTSIDE`).
 * Its performance reason is ADR-0036's measured LCP gain. Limit: measured 79,764 / 26,727 at the ADR-0036 head plus 15 percent, rounded up to
 * the next hundred.
 */
export const HOME_PRELOAD_LIMIT = { raw: 91_800, gzip: 30_800 } as const;

/** Printed once after any limit failure (ADR-0035): the fix is fewer bytes, not a higher limit. */
export const CUT_BYTES_FIRST =
  "Cut bytes first: move code that the first paint or the failing load does not need behind a lazy boundary, or delete it. A limit changes only through an ADR that names the performance reason (ADR-0035).";

/** One fixed message when `index.html` preloads a file the build lacks. */
export const PRELOAD_MISSING = "index.html preloads a file that is not in the build";

/** The home screen's bucket name (planning#244): the screen of `/`, preloaded by the HTML with the route table. */
const HOME_SCREEN = "nearby/Nearby";

/** One fixed message when `index.html` preloads a lazy file of neither the route table nor the home screen. */
export const PRELOAD_OUTSIDE =
  "index.html preloads a file outside the route table and the home screen (ADR-0036)";

/**
 * One limit for every lazy screen (planning#207, ADR-0020 amendment). A screen is a chunk the route table
 * (`src/routes.tsx`) lists in its `dynamicImports`: exactly the screens its loaders import. Each screen counts its
 * chunk, its CSS and its full static `imports` closure, chunks it shares with other roots included (ADR-0029), plus
 * the route table's closure, which loads before any screen. Every screen is on the LCP path of its own deep link.
 * The largest, Nearby, measured 85,724 / 29,552; headroom only (ADR-0035). A new screen needs no line of
 * its own; it counts only in the total lazy ceiling.
 */
export const PER_SCREEN_LIMIT = { raw: 98_600, gzip: 34_000 } as const;

/**
 * The app's route table (planning#207): a lazy chunk the built HTML preloads and the entry imports before the first
 * render. Its `dynamicImports` are the screens, and its closure counts in every screen's bucket. A lookalike key
 * matches nothing; a table no screen loads with fails closed as unclassified, as does any other dynamic chunk.
 */
const ROUTE_TABLE_ROOT = /^src\/routes\.tsx$/u;

/**
 * The deferred shell (ADR-0029): shell parts loaded after first paint, counted as the union of the static
 * closures of the deferred shell roots below. Measured 36,159 / 15,581; headroom only; the after-paint figure in ADR-0035 is non-binding.
 */
export const DEFERRED_SHELL_LIMIT = { raw: 41_600, gzip: 18_000 } as const;

/**
 * The map layer (planning#177, ADR-0029 amendment 2026-12-13, ADR-0030): the shell's one map, loaded lazily once and
 * kept across routes, in a bucket of its own so its growth (the Google base map of planning#156) shows on its own.
 * It counts the full static closure of `MAP_LAYER_ROOT`, shared chunks included. Measured 28,445 / 10,906; headroom
 * only; the after-paint figure in ADR-0035 is non-binding.
 */
export const MAP_LAYER_LIMIT = { raw: 32_800, gzip: 12_600 } as const;

/** The map layer's lazy root, by manifest key. A lookalike key matches nothing and fails closed. */
const MAP_LAYER_ROOT = /^src\/shell\/map\/MapLayer\.tsx$/u;

/**
 * The command palette (planning#195, ADR-0029 amendment 2026-12-14, ADR-0034): its trigger, loaded after first paint,
 * and the dialog, loaded on its first opening, in a bucket of their own like the map layer, because the deferred shell
 * has no room left. Since planning#307 the shortcut handler (the launcher) is a root here too, loaded once the page is
 * hydrated, so the first visit carries none of the palette; that root only classifies its chunk and changes no limit.
 * It counts the full static closure of `PALETTE_ROOTS`, shared chunks included. Measured 24,272 / 9,825; headroom only
 * (ADR-0035).
 */
export const PALETTE_LIMIT = { raw: 28_000, gzip: 11_300 } as const;

/** The palette's lazy roots, by exact manifest key. A lookalike key matches nothing and fails closed. */
const PALETTE_ROOTS: readonly RegExp[] = [
  /^src\/shell\/palette\/CommandPalette\.tsx$/u,
  /^src\/shell\/palette\/PaletteLauncher\.tsx$/u,
  /^src\/shell\/palette\/PaletteTrigger\.tsx$/u,
];

/**
 * One ceiling on every lazy file, each counted once however many buckets count it (ADR-0029); the worker has
 * its own bucket and is not in it. The service worker precaches every lazy file after load and idle, so the
 * ceiling bounds that download. Measured 232,577 / 83,545; headroom only; no raw bound, as the precache runs
 * nothing (ADR-0035). A new screen fits while the ceiling has room; past it, cut bytes or bring an ADR.
 */
export const TOTAL_LAZY_CEILING = { raw: 267_500, gzip: 96_100 } as const;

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
  /^src\/startup\.ts$/u,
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

/** The worker bucket: measured 5,415 / 2,440; headroom only (ADR-0035). */
export const WORKER_LIMIT = { raw: 6_300, gzip: 2_900 } as const;

/** One fixed message when the built app registers `/sw.js` but the build has no such file. */
export const WORKER_MISSING = "The app registers /sw.js but the build has no sw.js";

/** The registration call the app makes, as it appears in a minified chunk. */
export const WORKER_REGISTRATION_MODULE = '"src/sw/register.ts"';
export const WORKER_REGISTRATION = /register\(\s*[`"']\/sw\.js[`"']/u;

/**
 * planning#324 (ADR-0040): the 404 page's own script and stylesheet, a build of their own outside the Vite manifest
 * (`scripts/build/not-found-page.ts`), read from what `404.html` loads. Never on the app's first visit; their own
 * bucket and limit (headroom only: measured 15,114 / 4,567 plus 15 percent, rounded up to the next hundred). A file
 * `404.html` loads but the build lacks fails closed (`NOT_FOUND_MISSING`).
 */
export const NOT_FOUND_PAGE_LIMIT = { raw: 17_400, gzip: 5_300 } as const;

/** One fixed message when the build has no `404.html`. */
export const NOT_FOUND_PAGE_MISSING = "The build has no 404.html (planning#324, ADR-0040)";

/** One fixed message when `404.html` loads a script or stylesheet the build lacks. */
export const NOT_FOUND_MISSING = "404.html loads a script or stylesheet that is not in the build";

/** The JS and CSS files `404.html` loads (stylesheets and scripts), less the shared head scripts. */
export function notFoundFiles(html: string | null): string[] {
  const loaded = (html ?? "").matchAll(
    /<(?:link\b[^>]*\brel="stylesheet"[^>]*\bhref|script\b[^>]*\bsrc)="\/([^"]+)"/gu,
  );
  return [...loaded]
    .map(([, file = ""]) => file)
    .filter((file) => isCode(file) && !HEAD_SCRIPTS.some((script) => script === file));
}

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
 * The files `index.html` preloads, by path relative to the build root: every `<link rel="modulepreload">`, every
 * `<link rel="preload">` of a script or a stylesheet (planning#244), and every `<link rel="stylesheet">`. The route
 * table preload (planning#207, `scripts/build/route-table-preload.ts`) puts its chunks and the home screen's chunks and
 * stylesheets there; the prerender of `/` links the home screen's stylesheets as stylesheets (planning#244, ADR-0037).
 * Vite's own links for the entry's static imports and its stylesheet are there too; the caller drops the first-visit
 * files. A font preload is not a JS or CSS file and is not listed.
 */
export function htmlPreloads(indexHtml: string | null): string[] {
  const links = indexHtml?.match(/<link\b[^>]*>/gu) ?? [];
  return links
    .filter(
      (link) =>
        /\brel="(?:modulepreload|stylesheet)"/u.test(link) ||
        (/\brel="preload"/u.test(link) && /\bas="(?:script|style)"/u.test(link)),
    )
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

/** The files of the route table's static closure (planning#207): what the first-visit preload bucket counts. */
function tableClosure(manifest: Manifest, model: LazyModel): Set<string> {
  const pending = [...manifest.keys()].filter((key) => model.routeTableRoot.test(key));
  const seen = new Set<string>(pending);
  const files = new Set<string>();
  for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
    const chunk = manifest.get(key);
    if (chunk === undefined) continue;
    files.add(chunk.file);
    for (const next of chunk.imports)
      if (!seen.has(next)) {
        seen.add(next);
        pending.push(next);
      }
  }
  return files;
}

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
  notFoundHtml: string | null = null,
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
  const notFound = new Set(notFoundFiles(notFoundHtml));
  if ([...notFound].some((file) => !onDisk.has(file)))
    return { lines: [], problems: [NOT_FOUND_MISSING] };
  const files = chunks === null ? null : new Set([...chunks, ...heads]);
  if (manifest === null || files === null || [...files].some((file) => !onDisk.has(file)))
    return { lines: [], problems: [MANIFEST_FAILURE] };
  const preloaded = new Set(htmlPreloads(indexHtml).filter((file) => !files.has(file)));
  if ([...preloaded].some((file) => !onDisk.has(file)))
    return { lines: [], problems: [PRELOAD_MISSING] };
  // Every emitted file must be known to the manifest, as a chunk `file` or in a `css` list.
  const listed = new Set<string>([...heads, ...workers, ...notFound]);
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
  // planning#244: a preload outside the route table must be the home screen's, whose bucket counts it.
  const table = tableClosure(manifest, model);
  if (
    [...preloaded].some((file) => !table.has(file) && buckets.get(file)?.has(HOME_SCREEN) !== true)
  )
    return { lines: [], problems: [PRELOAD_OUTSIDE] };

  const sorted = [...assets];
  sorted.sort((a, b) => b.raw - a.raw || a.path.localeCompare(b.path));
  const lines = ["Production JS/CSS files, largest first (raw / gzip bytes):"];
  for (const { path, raw, gzip } of sorted) {
    const kind = files.has(path)
      ? "first-visit"
      : workers.some((worker) => worker === path)
        ? "worker"
        : notFound.has(path)
          ? "404 page"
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
  const preload = total(
    assets.filter((asset) => preloaded.has(asset.path) && table.has(asset.path)),
  );
  lines.push(bucketLine("First-visit preload", "limit", preload, FIRST_VISIT_PRELOAD_LIMIT));
  if (preload.raw > FIRST_VISIT_PRELOAD_LIMIT.raw || preload.gzip > FIRST_VISIT_PRELOAD_LIMIT.gzip)
    problems.push(
      `First-visit preload limit exceeded: ${FIRST_VISIT_PRELOAD_LIMIT.raw} raw / ${FIRST_VISIT_PRELOAD_LIMIT.gzip} gzip bytes`,
    );
  const home = total(assets.filter((asset) => preloaded.has(asset.path) && !table.has(asset.path)));
  lines.push(bucketLine("Home screen preload", "limit", home, HOME_PRELOAD_LIMIT));
  if (home.raw > HOME_PRELOAD_LIMIT.raw || home.gzip > HOME_PRELOAD_LIMIT.gzip)
    problems.push(
      `Home screen preload limit exceeded: ${HOME_PRELOAD_LIMIT.raw} raw / ${HOME_PRELOAD_LIMIT.gzip} gzip bytes`,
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
  if (notFound.size > 0) {
    const page = total(sorted.filter((asset) => notFound.has(asset.path)));
    lines.push(bucketLine("404 page", "limit", page, NOT_FOUND_PAGE_LIMIT));
    if (page.raw > NOT_FOUND_PAGE_LIMIT.raw || page.gzip > NOT_FOUND_PAGE_LIMIT.gzip)
      problems.push(
        `404 page limit exceeded: ${NOT_FOUND_PAGE_LIMIT.raw} raw / ${NOT_FOUND_PAGE_LIMIT.gzip} gzip bytes`,
      );
  }
  return { lines, problems };
}

export async function bundleMain(args: readonly string[]): Promise<number> {
  const root = resolve(args[0] ?? "apps/web/dist/client");
  const manifest = await readFile(join(root, MANIFEST_PATH), "utf8").catch(() => null);
  const indexHtml = await readFile(join(root, "index.html"), "utf8").catch(() => null);
  // planning#324: every build has the 404 page; without it, an unknown path would get a bare 404.
  const notFoundHtml = await readFile(join(root, "404.html"), "utf8").catch(() => null);
  if (notFoundHtml === null) {
    console.error(NOT_FOUND_PAGE_MISSING);
    return 1;
  }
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
  const report = evaluateBundle(
    assets,
    manifest,
    indexHtml,
    LAZY_MODEL,
    registersWorker,
    notFoundHtml,
  );
  for (const line of report.lines) console.log(line);
  for (const problem of report.problems) console.error(problem);
  // Limits are checked only once the build is classified, which is when the report has lines; a fail-closed error has none.
  if (report.lines.length > 0 && report.problems.length > 0) console.error(CUT_BYTES_FIRST);
  return report.problems.length === 0 ? 0 : 1;
}
