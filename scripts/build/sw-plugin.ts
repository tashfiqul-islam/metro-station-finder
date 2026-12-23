import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Build step of the offline shell worker (METRO-106, ADR-0024): after the client build is on disk it lists
 * the shell, checks the list against Vite's manifest, derives the version from the content and writes
 * `sw.js` beside `index.html`. The worker source itself (`apps/web/src/sw/`) is bundled by the caller,
 * which injects `bundle`, so this module stays free of Vite and testable with a plain directory.
 */

export interface WorkerConfig {
  readonly version: string;
  readonly precache: readonly string[];
  readonly kill: boolean;
}

/**
 * Build output that is never part of the offline shell. `sw.js` is excluded because it is the worker.
 * `favicon.ico` stays in the shell (METRO-123): a page fetch of it fails only while Playwright intercepts the
 * request, which is a test-tool abort, not a server behaviour (evidence: https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-123.md).
 */
const NOT_SHELL = new Set([
  "sw.js",
  // The large, maskable and monochrome PNG icons are only read by an install prompt, online (METRO-106 review):
  // about 250 KB the offline shell does not need. `icons/icon-192.png` and `apple-touch-icon.png` stay.
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "icons/icon-monochrome-512.png",
  // The share image is fetched by link-preview crawlers, never by the app: about 0.5 MB the shell must not
  // download or serve from a worker (METRO-122).
  "og/og-default.png",
  // The manifest screenshots are read only by an install prompt, online (planning#303).
  "screenshots/fare-narrow.png",
  "screenshots/fare-wide.png",
  "_headers",
  ".assetsignore",
  "robots.txt",
  // planning#348: read only by crawlers, like robots.txt.
  "sitemap.xml",
  "licenses.txt",
  "wrangler.json",
  ".dev.vars",
  // planning#324 (`not-found-page.ts`): the 404 pages answer only online misses, with a 404 (`/404.html` itself
  // redirects, so it could not be precached). Offline, an unknown path gets `/` as before (`pageKey`).
  "404.html",
  "station/404.html",
  "fare/404.html",
]);
/** The 404 page's own script and stylesheet (planning#324): never needed offline. */
const NOT_FOUND_FILE = /^assets\/not-found-[^/]+\.(?:js|css)$/u;
const NOT_SHELL_DIRECTORIES = new Set([".vite"]);

const PLACEHOLDER_VERSION = "000000000000";

/** Fixed message: the file list never goes into it. */
export const SHELL_MISMATCH =
  "The offline shell list does not match .vite/manifest.json: a built file is missing from the output";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every build file as a path relative to `root`, with forward slashes. */
export async function listFiles(root: string, directory = root): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!NOT_SHELL_DIRECTORIES.has(entry.name)) found.push(...(await listFiles(root, path)));
    } else {
      found.push(path.slice(root.length + 1).replaceAll("\\", "/"));
    }
  }
  return found;
}

/**
 * A route's own page at the build root (`fare.html`, planning#244), or a station's under its route's folder
 * (`station/farmgate.html`, planning#305): served at `/fare` and `/station/farmgate`, so cached under that path.
 */
const ROUTE_PAGE = /^([a-z][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)?)\.html$/u;

/** The file a shell path is read from: `/` is index.html, a route's page path its `.html` file, else the path. */
export const shellFile = (path: string): string =>
  path === "/"
    ? "index.html"
    : /^\/[a-z][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*)?$/u.test(path)
      ? `${path.slice(1)}.html`
      : path.slice(1);

/**
 * A fare pair's page (`fare/uttara-north/motijheel.html`, planning#306): 240 of them, about 6.5 MB, never precached.
 * Offline, a pair's link gets the `/fare` page (`pageKey`), which draws the pair afresh.
 */
const FARE_PAIR_PAGE = /^fare\/[^/]+\/[^/]+\.html$/u;

/**
 * URL paths of the shell: "/" first (index.html), then every other file, sorted; a route's page (`fare.html`) by the
 * path that serves it (`/fare`). No source maps and no fare pair pages.
 */
export function shellPaths(files: readonly string[]): string[] {
  const paths = files
    .filter(
      (file) =>
        !NOT_SHELL.has(file) &&
        !file.endsWith(".map") &&
        file !== "index.html" &&
        !FARE_PAIR_PAGE.test(file) &&
        !NOT_FOUND_FILE.test(file),
    )
    .map((file) => `/${file.replace(ROUTE_PAGE, "$1")}`);
  paths.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return files.includes("index.html") ? ["/", ...paths] : paths;
}

/** Every file Vite's manifest names (chunk `file`, `css`, `assets`) as a URL path. Null when unreadable. */
export function manifestPaths(text: string): string[] | null {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(data)) return null;
  const paths: string[] = [];
  for (const chunk of Object.values(data)) {
    if (!isRecord(chunk)) return null;
    for (const key of ["file", "css", "assets"]) {
      const value = chunk[key];
      if (typeof value === "string") paths.push(`/${value}`);
      else if (Array.isArray(value)) {
        const items: unknown[] = value;
        for (const item of items) {
          if (typeof item !== "string") return null;
          paths.push(`/${item}`);
        }
      }
    }
  }
  return paths;
}

/** Version: a hash of every shell path and its bytes, so any changed file gives a new cache name. */
export function versionOf(entries: readonly (readonly [string, Uint8Array])[]): string {
  const hash = createHash("sha256");
  for (const [path, bytes] of entries) {
    hash.update(`${path}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest("hex").slice(0, 12);
}

export interface WorkerBuild {
  /** Bundles `apps/web/src/sw/sw.ts` with the config baked in; returns the script text. */
  readonly bundle: (config: WorkerConfig) => Promise<string>;
  /** Build the kill-switch worker instead of the shell worker (ADR-0024). */
  readonly kill: boolean;
}

/** Computes the config of a finished client build and writes `sw.js` into it. Returns the config. */
export async function writeWorker(root: string, build: WorkerBuild): Promise<WorkerConfig> {
  const precache = shellPaths(await listFiles(root));
  const manifest = await readFile(join(root, ".vite", "manifest.json"), "utf8").catch(() => null);
  const listed = manifest === null ? null : manifestPaths(manifest);
  if (listed === null || !listed.every((path) => precache.includes(path))) {
    throw new Error(SHELL_MISMATCH);
  }
  const entries = await Promise.all(
    precache.map(async (path) => [path, await readFile(join(root, shellFile(path)))] as const),
  );
  // The version covers the worker's own bytes too: a release that changes only the worker logic (or switches
  // the kill flag) must not reuse the cache name of the worker that is live. The bundle contains its version,
  // so it is built once with a fixed placeholder, hashed, and built again with the real one.
  const text = new TextEncoder();
  const draft = await build.bundle({ version: PLACEHOLDER_VERSION, precache, kill: build.kill });
  const version = versionOf([
    ...entries,
    ["worker", text.encode(draft)],
    ["kill", text.encode(String(build.kill))],
  ]);
  const config: WorkerConfig = { version, precache, kill: build.kill };
  await writeFile(join(root, "sw.js"), await build.bundle(config));
  return config;
}

/** The Vite plugin: runs once, after the client environment has been written. */
export function serviceWorkerPlugin(build: WorkerBuild) {
  return {
    name: "metro-service-worker",
    apply: "build" as const,
    applyToEnvironment: (environment: { readonly name: string }): boolean =>
      environment.name === "client",
    writeBundle: {
      order: "post" as const,
      handler: async (options: { readonly dir?: string | undefined }): Promise<void> => {
        if (options.dir === undefined) throw new Error(SHELL_MISMATCH);
        await writeWorker(options.dir, build);
      },
    },
  };
}
