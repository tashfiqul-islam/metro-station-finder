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

/** A lazy screen: its dynamic-entry chunk, its full static `imports` closure and their CSS share these limits. */
export interface ScreenLimit {
  readonly name: string;
  readonly raw: number;
  readonly gzip: number;
}

/**
 * Lazy screens by Vite manifest key (the source path of the dynamic entry; stable, unlike the hashed file
 * name). A new screen is added here with its own fixed limits, in the PR that adds it, with the owner's
 * approval (ADR-0023, ADR-0029). The limit counts the screen's full static closure, chunks it shares with other
 * roots included (ADR-0029). Nearby's closure measures 91,364 raw / 25,641 gzip at 287f3a8; 120,000 / 30,000 is
 * unchanged and leaves 31 percent raw and 17 percent gzip. Settings (planning#193) measures 22,377 / 7,103 on its
 * branch (its JS and CSS, and the type and dataset chunks it shares with Nearby); the limit is that plus 30 percent,
 * rounded up to the next hundred. Route and fare (planning#190) measured 43,612 / 14,428 on its branch; its limit is
 * that plus 30 percent, rounded up to the next hundred. Station detail (planning#194) measured 33,134 / 12,572 on its
 * branch (its JS and CSS and the chunks it shares with Nearby, Route and fare and Settings); its limit is that plus
 * 30 percent, rounded up to the next hundred.
 */
export const LAZY_SCREEN_LIMITS: ReadonlyMap<string, ScreenLimit> = new Map([
  ["src/features/nearby/Nearby.tsx", { name: "nearby", raw: 120_000, gzip: 30_000 }],
  ["src/features/fare/FareScreen.tsx", { name: "fare", raw: 56_700, gzip: 18_800 }],
  ["src/features/settings/SettingsScreen.tsx", { name: "settings", raw: 29_100, gzip: 9_300 }],
  ["src/features/station/StationScreen.tsx", { name: "station", raw: 43_100, gzip: 16_400 }],
]);

/**
 * The deferred shell (ADR-0029): shell parts loaded after first paint, counted as the union of the static
 * closures of the deferred shell roots below. Measured 20,061 raw / 8,979 gzip at 287f3a8, plus the rev-10 section
 * nav measured lazy on a trial build (4,815 / 1,642): 24,876 / 10,621. 32,000 / 14,000 left 29 percent raw
 * and 32 percent gzip. planning#197 adds the Google base map to the Maps adapter chunk (`maps-*.js`, 5,241 / 2,548 to
 * 9,143 / 4,003; no other shell chunk grows): measured 31,270 / 13,616 on abc92d3 and 35,172 / 15,062 with it, so
 * the limit rises by that need only (3,902 / 1,446, rounded up to the next hundred), to 36,000 / 15,500 (ADR-0020
 * amendment 2026-12-14).
 */
export const DEFERRED_SHELL_LIMIT = { raw: 36_000, gzip: 15_500 } as const;

/**
 * The map layer (planning#177, ADR-0029 amendment 2026-12-13, ADR-0030): the shell's one map, loaded lazily once and
 * kept across routes, in a bucket of its own so its growth (the Google base map of planning#156) shows on its own.
 * It counts the full static closure of `MAP_LAYER_ROOT`, shared chunks included. Measured 21,779 raw /
 * 8,143 gzip on the planning#177 branch (its JS and CSS, the shared button CSS and the station dataset chunk it shares
 * with Nearby and the Maps adapter); the limit is that plus 30 percent, rounded up to the next hundred. planning#197
 * (the marks over the Google base map) measured 24,115 / 9,313 on abc92d3 and 28,236 / 10,739 with it, so the limit
 * rises by that need only (4,121 / 1,426, rounded up to the next hundred), to 32,600 / 12,100 (ADR-0020 amendment
 * 2026-12-14).
 */
export const MAP_LAYER_LIMIT = { raw: 32_600, gzip: 12_100 } as const;

/** The map layer's lazy root, by manifest key. A lookalike key matches nothing and fails closed. */
const MAP_LAYER_ROOT = /^src\/shell\/map\/MapLayer\.tsx$/u;

/**
 * One ceiling on every lazy file, each counted once however many buckets count it (ADR-0029); the worker has
 * its own bucket and is not in it. Measured 108,045 raw / 33,028 gzip at 287f3a8, plus the lazy nav: 112,860 /
 * 34,670. 147,000 / 45,000 leaves 30 percent of each. A new screen raises it by that screen's measured need in
 * the PR that adds the screen. Settings (planning#193): total lazy 125,045 / 41,552 at 4f44801, 137,678 / 45,925
 * with the screen; the ceiling rises by that 12,633 / 4,373, rounded up to the next hundred.
 * Route and fare (planning#190): total lazy 137,810 / 45,983 at ba3c4c9, 159,451 / 54,772 with the screen; the
 * ceiling rises by that 21,641 / 8,789, rounded up to the next hundred.
 * Station detail (planning#194): total lazy 159,620 / 54,847 at 61b3532, 174,676 / 61,805 with the screen; the
 * ceiling rises by that 15,056 / 6,958, rounded up to the next hundred.
 */
export const TOTAL_LAZY_CEILING = { raw: 196_500, gzip: 65_200 } as const;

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
  readonly screens: ReadonlyMap<string, ScreenLimit>;
  readonly shellRoots: readonly RegExp[];
  readonly mapLayerRoot: RegExp;
}
export const LAZY_MODEL: LazyModel = {
  screens: LAZY_SCREEN_LIMITS,
  shellRoots: DEFERRED_SHELL_ROOTS,
  mapLayerRoot: MAP_LAYER_ROOT,
};

/** Fixed prefix; the keys of the unclassified chunks follow, in manifest order. */
export const UNCLASSIFIED_PREFIX =
  "Unclassified lazy chunk, add it to the per-screen limits or the deferred shell roots (ADR-0029): ";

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
    if (typeof file !== "string" || imports === null || css === null) return null;
    manifest.set(key, { file, imports, css, isEntry: value["isEntry"] === true });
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

export interface BudgetReport {
  readonly lines: string[];
  readonly problems: string[];
}

const SHELL = "deferred-shell";
const MAP_LAYER = "map-layer";
const isCode = (file: string) => /\.(js|css)$/u.test(file);

const total = (assets: readonly Asset[]) => ({
  raw: assets.reduce((sum, asset) => sum + asset.raw, 0),
  gzip: assets.reduce((sum, asset) => sum + asset.gzip, 0),
});

/**
 * Buckets of each lazy JS/CSS file: the screens, the deferred shell and the map layer whose roots reach it. Each
 * root counts its own file, its CSS and the full static `imports` closure below it, minus first-visit files, so a
 * chunk two roots import counts in both (ADR-0029). Chunks no root reaches are returned as keys, unless the key
 * is CSS-only and its stylesheet is already counted in a bucket (the key Vite emits for a stylesheet two roots
 * list). So are
 * `src/features/` keys a shell root (deferred shell or map layer) reaches: a screen hidden in the shell.
 * `dynamicImports` are never followed: a dynamic entry is a root or it is unclassified.
 */
function classifyLazy(manifest: Manifest, first: ReadonlySet<string>, model: LazyModel) {
  const buckets = new Map<string, Set<string>>();
  const reached = new Set<string>();
  const shellReached = new Set<string>();
  for (const root of manifest.keys()) {
    const bucket =
      model.screens.get(root)?.name ??
      (model.shellRoots.some((rule) => rule.test(root))
        ? SHELL
        : model.mapLayerRoot.test(root)
          ? MAP_LAYER
          : null);
    if (bucket === null) continue;
    const seen = new Set<string>([root]);
    const pending = [root];
    for (let key = pending.pop(); key !== undefined; key = pending.pop()) {
      const chunk = manifest.get(key);
      if (chunk === undefined) continue;
      reached.add(key);
      if (bucket === SHELL || bucket === MAP_LAYER) shellReached.add(key);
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
  return { buckets, unclassified, shellScreens };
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
  // Every emitted file must be known to the manifest, as a chunk `file` or in a `css` list.
  const listed = new Set<string>([...heads, ...workers]);
  for (const chunk of manifest.values()) {
    listed.add(chunk.file);
    for (const file of chunk.css) listed.add(file);
  }
  if (assets.some((asset) => !listed.has(asset.path)))
    return { lines: [], problems: [MANIFEST_STALE] };
  // Fail closed: a lazy chunk no screen or deferred shell root reaches has no limit, so it cannot pass.
  const { buckets, unclassified, shellScreens } = classifyLazy(manifest, files, model);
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
  const usedBy = (name: string) =>
    total(sorted.filter((asset) => buckets.get(asset.path)?.has(name) === true));
  for (const { name, raw, gzip } of model.screens.values()) {
    const used = usedBy(name);
    lines.push(bucketLine(`Lazy screen ${name}`, "limit", used, { raw, gzip }));
    if (used.raw > raw || used.gzip > gzip)
      problems.push(`Lazy screen limit exceeded for ${name}: ${raw} raw / ${gzip} gzip bytes`);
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
