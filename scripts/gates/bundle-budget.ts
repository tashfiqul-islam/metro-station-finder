import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * Two budgets (planning#321): the first visit and the total JS. A limit changes only through an ADR that names the
 * performance reason; cut bytes first (`CUT_BYTES_FIRST`).
 *
 * First-visit JS (ADR-0035): every JS file of the first visit (the entry chunk, the chunks it imports statically and
 * the public head script). Measured 249,239 raw / 79,384 gzip; kept at 250,000 / 80,000 (CTO ruling on planning#240).
 */
export const FIRST_VISIT_JS_BUDGET = { raw: 250_000, gzip: 80_000 } as const;

/**
 * Every JS file the build emits, lazy chunks and the service worker included, each counted once; gzip is the sum of
 * each file's own gzip size. Measured 412,777 / 146,375 at 2cf256a plus 15 percent, rounded up to the next thousand.
 */
export const TOTAL_JS_BUDGET = { raw: 475_000, gzip: 169_000 } as const;

/** Printed once after any limit failure (ADR-0035): the fix is fewer bytes, not a higher limit. */
export const CUT_BYTES_FIRST =
  "Cut bytes first: move code that the first paint does not need behind a lazy boundary, or delete it. A limit changes only through an ADR that names the performance reason (ADR-0035).";

/**
 * Classic scripts that `index.html` loads from `apps/web/public/` by their own name (METRO-105, ADR-0021). Vite copies
 * them unhashed and leaves them out of the manifest, but they are on the first-visit path, so they count there.
 */
export const HEAD_SCRIPTS = ["theme-boot.js"] as const;

export const MANIFEST_PATH = ".vite/manifest.json";
/** One fixed message for every way the first-visit set cannot be computed. */
export const MANIFEST_FAILURE =
  "First-visit set cannot be computed: .vite/manifest.json is missing, unparsable, has no index.html entry, or names a file that is not built";

export interface Asset {
  /** Path relative to the build root, with forward slashes. */
  readonly path: string;
  readonly raw: number;
  readonly gzip: number;
}

/** Every built `.js` file under `root`, with its raw and gzip size. */
export async function collectAssets(root: string): Promise<Asset[]> {
  const assets: Asset[] = [];
  const walk = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith(".js")) {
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
 * `<link rel="preload">` of a script or a stylesheet, and every `<link rel="stylesheet">`. The e2e specs read it; a
 * font preload is not listed.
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

interface Size {
  readonly raw: number;
  readonly gzip: number;
}

const total = (assets: readonly Asset[]): Size => ({
  raw: assets.reduce((sum, asset) => sum + asset.raw, 0),
  gzip: assets.reduce((sum, asset) => sum + asset.gzip, 0),
});

const over = (used: Size, limit: Size) => used.raw > limit.raw || used.gzip > limit.gzip;

const line = (label: string, used: Size, limit: Size) =>
  `${label}: ${used.raw} bytes raw; ${used.gzip} bytes gzip (budget ${limit.raw} / ${limit.gzip})`;

/** Checks the built JS against the two budgets. `assets` are the build's `.js` files. */
export function evaluateBundle(
  assets: readonly Asset[],
  manifestText: string | null,
): BudgetReport {
  if (assets.length === 0) return { lines: [], problems: ["No production JS artifacts found"] };
  const manifest = parseManifest(manifestText);
  const chunks = manifest === null ? null : firstVisitFiles(manifest);
  const onDisk = new Set(assets.map((asset) => asset.path));
  // The entry and its static imports must be built; a head script is counted when present.
  if (chunks === null || [...chunks].some((file) => file.endsWith(".js") && !onDisk.has(file)))
    return { lines: [], problems: [MANIFEST_FAILURE] };
  const files = new Set([...chunks, ...HEAD_SCRIPTS].filter((file) => file.endsWith(".js")));
  const lines = ["Production JS files, largest first (raw / gzip bytes):"];
  for (const { path, raw, gzip } of assets)
    lines.push(`  ${path}: ${raw} raw; ${gzip} gzip${files.has(path) ? "; first-visit" : ""}`);
  const first = total(assets.filter((asset) => files.has(asset.path)));
  const all = total(assets);
  lines.push(
    line("First-visit JS", first, FIRST_VISIT_JS_BUDGET),
    line("Total JS", all, TOTAL_JS_BUDGET),
  );
  const problems: string[] = [];
  if (over(first, FIRST_VISIT_JS_BUDGET))
    problems.push(
      `Bundle budget exceeded for the first visit JS: ${FIRST_VISIT_JS_BUDGET.raw} raw / ${FIRST_VISIT_JS_BUDGET.gzip} gzip bytes`,
    );
  if (over(all, TOTAL_JS_BUDGET))
    problems.push(
      `Bundle budget exceeded for the total JS: ${TOTAL_JS_BUDGET.raw} raw / ${TOTAL_JS_BUDGET.gzip} gzip bytes`,
    );
  return { lines, problems };
}

export async function bundleMain(args: readonly string[]): Promise<number> {
  const root = resolve(args[0] ?? "apps/web/dist/client");
  const manifest = await readFile(join(root, MANIFEST_PATH), "utf8").catch(() => null);
  const report = evaluateBundle(await collectAssets(root), manifest);
  for (const text of report.lines) console.log(text);
  for (const problem of report.problems) console.error(problem);
  // Limits are checked only once the first-visit set is known, which is when the report has lines.
  if (report.lines.length > 0 && report.problems.length > 0) console.error(CUT_BYTES_FIRST);
  return report.problems.length === 0 ? 0 : 1;
}
