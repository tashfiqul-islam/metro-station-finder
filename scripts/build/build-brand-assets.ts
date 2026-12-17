import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";
import { chromiumRasteriser, type Rasteriser } from "./brand-chromium.ts";
import { imageSize } from "./image-size.ts";

/**
 * Brand and install assets (METRO-107). The vector sources live in `apps/web/brand/` (not shipped, not
 * imported by the app); this script turns them into the files the browser, phones and install prompts use,
 * in `apps/web/public/`. The generated files are committed, so a deploy never needs a browser.
 *
 * The pure parts (plan, ICO packing, manifest, lock) are tested with a fake rasteriser. The real one is
 * `brand-chromium.ts` (the repository's Playwright and Chromium, no new dependency); it is exercised by
 * `e2e/brand-assets.e2e.ts`, which regenerates everything and compares decoded pixels with the committed files.
 * Usage: `bun run scripts/build/build-brand-assets.ts --write | --check` (needs `playwright install chromium`).
 */
export const BRAND_DIR = "apps/web/brand";
export const PUBLIC_DIR = "apps/web/public";
export const LOCK_FILE = "assets.lock.json";

/**
 * Text outputs are compared byte for byte; PNG and ICO pixels may differ by this much per channel (of 255).
 * PNG bytes depend on the Chromium build and OS, so decoded pixels are the drift check for binaries. The
 * regenerated icons matched the committed ones with a largest difference of 0 on the author's machine; do not
 * raise this to pass a hosted run, report the failure instead.
 */
export const PIXEL_TOLERANCE = 1;

/** True when both PNGs decode to the same size and no channel differs by more than PIXEL_TOLERANCE. */
export async function samePixels(
  rasteriser: Rasteriser,
  a: Uint8Array,
  b: Uint8Array,
): Promise<boolean> {
  const largest = await rasteriser.largestDifference(a, b);
  return largest >= 0 && largest <= PIXEL_TOLERANCE;
}

interface PngJob {
  readonly out: string;
  readonly source: string;
  /** Pixel width, and the height too unless `height` is given. */
  readonly size: number;
  /** Set only for a non-square output (the share image). */
  readonly height?: number;
}

/**
 * Each PNG: the master it is drawn from and its pixel size. The apple-touch icon is opaque and full-bleed. The
 * share image (METRO-122) is the one non-square job: a 1200 x 630 master with outlined text and an opaque
 * background, drawn at its own size so no pixel is resampled.
 */
export const PNG_JOBS: readonly PngJob[] = [
  { out: "apple-touch-icon.png", source: "apple-touch-icon.svg", size: 180 },
  { out: "icons/icon-192.png", source: "app-icon.svg", size: 192 },
  { out: "icons/icon-512.png", source: "app-icon.svg", size: 512 },
  { out: "icons/icon-maskable-192.png", source: "app-icon-maskable.svg", size: 192 },
  { out: "icons/icon-maskable-512.png", source: "app-icon-maskable.svg", size: 512 },
  { out: "icons/icon-monochrome-512.png", source: "icon-monochrome.svg", size: 512 },
  { out: "og/og-default.png", source: "og-default.svg", size: 1200, height: 630 },
];

/** The ICO holds a 16 and a 32 drawn from the micro mark and a 48 from the small mark. */
export const ICO_JOBS: readonly { readonly source: string; readonly size: number }[] = [
  { source: "mark-micro.svg", size: 16 },
  { source: "mark-micro.svg", size: 32 },
  { source: "mark-small.svg", size: 48 },
];

export const COPY_JOBS: readonly { readonly out: string; readonly source: string }[] = [
  { out: "favicon.svg", source: "favicon.svg" },
];

export const ROBOTS_TXT =
  "User-agent: *\nAllow: /\n# Add after deploy: Sitemap: <absolute URL of /sitemap.xml>\n";

/**
 * The web app manifest. No `serviceworker` member (the manifest has none). One offline claim, in `description`
 * and exactly `MANIFEST_OFFLINE_CLAIM`: the offline shell worker of METRO-106 (ADR-0024) now backs it; before
 * that the manifest made none. `screenshots` (planning#303): one narrow and one wide capture of Route and fare from
 * the built app (`capture-screenshots.ts`), station ids only, no position. `theme_color`
 * (#0B7A84, the brand teal, for the installed app's chrome) and `background_color` (#F2F6F6, the light page
 * colour, for the splash) come from the approved handoff; they differ from the page `theme-color` tags in
 * index.html, which follow the page background tokens (#F2F6F6 light, #060A0A dark).
 */
/** The one offline sentence the manifest may carry; `manifestProblems` rejects any other mention. */
export const MANIFEST_OFFLINE_CLAIM = "Stations and fares work offline.";

export const MANIFEST = {
  name: "Metro Station Finder",
  short_name: "Metro",
  description: `Find the nearest Dhaka MRT Line 6 station, the walk to it and the fare. ${MANIFEST_OFFLINE_CLAIM}`,
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone",
  orientation: "any",
  lang: "en",
  dir: "ltr",
  background_color: "#F2F6F6",
  theme_color: "#0B7A84",
  categories: ["navigation", "travel", "utilities"],
  icons: [
    { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    {
      src: "/icons/icon-maskable-192.png",
      sizes: "192x192",
      type: "image/png",
      purpose: "maskable",
    },
    {
      src: "/icons/icon-maskable-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
    {
      src: "/icons/icon-monochrome-512.png",
      sizes: "512x512",
      type: "image/png",
      purpose: "monochrome",
    },
  ],
  screenshots: [
    {
      src: "/screenshots/fare-narrow.png",
      sizes: "390x844",
      type: "image/png",
      form_factor: "narrow",
      label: "Route and fare on a phone: the fare and stops from Uttara North to Motijheel",
    },
    {
      src: "/screenshots/fare-wide.png",
      sizes: "1280x800",
      type: "image/png",
      form_factor: "wide",
      label: "Route and fare on a desktop: the fare and stops from Uttara North to Motijheel",
    },
  ],
} as const;

export const MANIFEST_JSON = `${JSON.stringify(MANIFEST, null, 2)}\n`;

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

/** Packs PNG images into one ICO file (PNG-in-ICO, 32 bits per pixel; sizes of 1 to 255). */
export function packIco(images: readonly { size: number; png: Uint8Array }[]): Uint8Array {
  const headerLength = 6 + 16 * images.length;
  const total = images.reduce((sum, image) => sum + image.png.length, headerLength);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint16(2, 1, true);
  view.setUint16(4, images.length, true);
  let offset = headerLength;
  images.forEach((image, index) => {
    const entry = 6 + 16 * index;
    view.setUint8(entry, image.size);
    view.setUint8(entry + 1, image.size);
    view.setUint16(entry + 4, 1, true);
    view.setUint16(entry + 6, 32, true);
    view.setUint32(entry + 8, image.png.length, true);
    view.setUint32(entry + 12, offset, true);
    out.set(image.png, offset);
    offset += image.png.length;
  });
  return out;
}

/** The PNG images inside an ICO built by `packIco`, in order. Null when the directory is inconsistent. */
export function unpackIco(bytes: Uint8Array): Uint8Array[] | null {
  const info = imageSize(bytes);
  if (info?.format !== "ico") return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const images: Uint8Array[] = [];
  for (let index = 0; index < info.sizes.length; index += 1) {
    const entry = 6 + 16 * index;
    const start = view.getUint32(entry + 12, true);
    const end = start + view.getUint32(entry + 8, true);
    if (end > bytes.length) return null;
    images.push(bytes.subarray(start, end));
  }
  return images;
}

export const NO_SIZE_PAIR = "SVG master has no width and height pair to resize";

const SIZE_PAIR = /width="\d+(\.\d+)?" height="\d+(\.\d+)?"/u;

/** Sets the root `width` and `height` (square unless `height` is given); throws when there is no pair. */
export function sized(svg: string, width: number, height = width): string {
  if (!SIZE_PAIR.test(svg)) throw new Error(NO_SIZE_PAIR);
  return svg.replace(SIZE_PAIR, `width="${width}" height="${height}"`);
}

export type Files = ReadonlyMap<string, Uint8Array>;

/** Renders a master at `width` x `height` and fails unless the PNG that comes back really has that size. */
async function raster(
  rasteriser: Rasteriser,
  label: string,
  svg: string,
  width: number,
  height = width,
): Promise<Uint8Array> {
  const png = await rasteriser.render(sized(svg, width, height), width, height);
  const info = imageSize(png);
  const [only] = info?.sizes ?? [];
  if (info?.format !== "png" || only?.width !== width || only.height !== height) {
    throw new Error(`${label} was not rendered as a ${width}x${height} PNG`);
  }
  return png;
}

/** Every generated file, keyed by its path under public/. `read` returns a master by its name in brand/. */
export async function buildAssets(
  rasteriser: Rasteriser,
  read: (name: string) => Promise<string>,
): Promise<Map<string, Uint8Array>> {
  const out = new Map<string, Uint8Array>();
  for (const job of COPY_JOBS) out.set(job.out, text(await read(job.source)));
  out.set("robots.txt", text(ROBOTS_TXT));
  out.set("manifest.webmanifest", text(MANIFEST_JSON));
  for (const job of PNG_JOBS) {
    out.set(
      job.out,
      await raster(rasteriser, job.out, await read(job.source), job.size, job.height),
    );
  }
  const icons: { size: number; png: Uint8Array }[] = [];
  for (const job of ICO_JOBS) {
    const label = `favicon.ico image ${job.size}`;
    icons.push({
      size: job.size,
      png: await raster(rasteriser, label, await read(job.source), job.size),
    });
  }
  out.set("favicon.ico", packIco(icons));
  return out;
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");

/** Code-unit order, so the lock text is the same on every machine (localeCompare depends on ICU data). */
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function hashes(files: Files): Record<string, string> {
  const entries = [...files];
  entries.sort(([a], [b]) => byCodeUnit(a, b));
  return Object.fromEntries(entries.map(([name, bytes]) => [name, sha256(bytes)]));
}

/** PNG and ICO bytes depend on the Chromium build and OS, so they are never hashed into the lock. */
export const isBinaryOutput = (name: string): boolean => /\.(png|ico)$/u.test(name);

const textOutputs = (files: Files): Map<string, Uint8Array> =>
  new Map([...files].filter(([name]) => !isBinaryOutput(name)));

/** The lock: the SHA-256 of every master and of every text output (svg, manifest, robots.txt). */
export function lockText(sources: Files, outputs: Files): string {
  const lock = { sources: hashes(sources), outputs: hashes(textOutputs(outputs)) };
  return `${JSON.stringify(lock, null, 2)}\n`;
}

/**
 * Problems found by comparing the committed masters and text outputs with the lock: a master edited without
 * regenerating, a text output edited by hand, a file added or removed. Binary outputs are not in the lock
 * (the Chromium pixel comparison covers them). Empty when they agree.
 */
export function lockProblems(lock: string, sources: Files, outputs: Files): string[] {
  let expected: unknown;
  try {
    expected = JSON.parse(lock);
  } catch {
    return [`${LOCK_FILE} is not valid JSON`];
  }
  const problems: string[] = [];
  const sections: [string, Files][] = [
    ["sources", sources],
    ["outputs", textOutputs(outputs)],
  ];
  for (const [section, files] of sections) {
    const recorded = isRecord(expected) ? expected[section] : undefined;
    if (!isRecord(recorded)) {
      problems.push(`${LOCK_FILE} has no "${section}" section`);
      continue;
    }
    const actual = hashes(files);
    for (const name of new Set([...Object.keys(recorded), ...Object.keys(actual)])) {
      if (recorded[name] !== actual[name])
        problems.push(`${section}/${name} differs from ${LOCK_FILE}`);
    }
  }
  return problems;
}

/** Fresh output against the committed file: bytes for text, decoded pixels for PNG and ICO. */
export async function sameOutput(
  rasteriser: Rasteriser,
  name: string,
  fresh: Uint8Array,
  committed: Uint8Array | null,
): Promise<boolean> {
  if (committed === null) return false;
  if (name.endsWith(".png")) return samePixels(rasteriser, fresh, committed);
  if (name.endsWith(".ico")) {
    const a = unpackIco(fresh);
    const b = unpackIco(committed);
    if (a === null || b === null || a.length !== b.length) return false;
    for (const [index, image] of a.entries()) {
      if (!(await samePixels(rasteriser, image, b[index] ?? new Uint8Array()))) return false;
    }
    return true;
  }
  return sha256(fresh) === sha256(committed);
}

export interface BrandDeps {
  readonly root: string;
  readonly rasteriser: Rasteriser;
  readonly log: (line: string) => void;
}

async function readAll(
  directory: string,
  names: readonly string[],
): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  for (const name of names) files.set(name, await readFile(join(directory, name)));
  return files;
}

/** The names of the SVG masters in brand/. */
export async function listMasters(root: string): Promise<string[]> {
  const names = (await readdir(join(root, BRAND_DIR))).filter((name) => name.endsWith(".svg"));
  names.sort(byCodeUnit);
  return names;
}

/**
 * `--write` regenerates the files and the lock; `--check` regenerates in memory and fails when a committed
 * file differs (decoded pixels for PNG and ICO) or the lock is out of date. Returns the exit code.
 */
export async function brandMain(args: readonly string[], deps: BrandDeps): Promise<number> {
  const mode = args[0];
  if (mode !== "--write" && mode !== "--check") {
    deps.log("Usage: build-brand-assets.ts --write | --check");
    return 2;
  }
  const brand = join(resolve(deps.root), BRAND_DIR);
  const pub = join(resolve(deps.root), PUBLIC_DIR);
  const masters = await readAll(brand, await listMasters(deps.root));
  const fresh = await buildAssets(deps.rasteriser, (name) =>
    Promise.resolve(new TextDecoder().decode(masters.get(name))),
  );
  if (mode === "--write") {
    for (const [name, bytes] of fresh) {
      await mkdir(dirname(join(pub, name)), { recursive: true });
      await writeFile(join(pub, name), bytes);
    }
    await writeFile(join(brand, LOCK_FILE), lockText(masters, fresh));
    deps.log(`Wrote ${fresh.size} files to ${PUBLIC_DIR} and ${LOCK_FILE}`);
    return 0;
  }
  const problems: string[] = [];
  const committed = new Map<string, Uint8Array>();
  for (const [name, bytes] of fresh) {
    const existing = await readFile(join(pub, name)).catch(() => null);
    if (existing !== null) committed.set(name, existing);
    if (!(await sameOutput(deps.rasteriser, name, bytes, existing))) {
      problems.push(`${PUBLIC_DIR}/${name} differs from the regenerated output`);
    }
  }
  const lock = await readFile(join(brand, LOCK_FILE), "utf8").catch(() => "");
  problems.push(...lockProblems(lock, masters, committed));
  for (const problem of problems) deps.log(problem);
  if (problems.length === 0) deps.log(`${fresh.size} generated files match the masters`);
  return problems.length === 0 ? 0 : 1;
}

/** The command line: opens the rasteriser, runs `--write` or `--check`, and always closes it. */
export async function cliMain(
  args: readonly string[],
  open: () => Promise<Rasteriser>,
  deps: Omit<BrandDeps, "rasteriser">,
): Promise<number> {
  const rasteriser = await open();
  try {
    return await brandMain(args, { ...deps, rasteriser });
  } finally {
    await rasteriser.close();
  }
}

const ICON_SIZES = /^(\d+)x(\d+)$/u;
const PURPOSES = new Set(["any", "maskable", "monochrome"]);
const REQUIRED_ICONS: readonly [string, string][] = [
  ["192x192", "any"],
  ["512x512", "any"],
  ["192x192", "maskable"],
  ["512x512", "maskable"],
  ["512x512", "monochrome"],
];

/** An icon member of a manifest: the part that names a file. */
export interface ManifestFile {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
}

/** The object entries of `data[key]`; each entry that is not an object is reported in `problems`. */
function members(
  data: Record<string, unknown>,
  key: string,
  problems: string[],
): Record<string, unknown>[] {
  const value = data[key];
  if (!Array.isArray(value)) return [];
  const items: unknown[] = value;
  items.forEach((item, index) => {
    if (!isRecord(item)) problems.push(`${key}[${index}] is not an object`);
  });
  return items.filter(isRecord);
}

/** Schema problems of a parsed manifest (what installability and this ticket require). Empty when valid. */
export function manifestProblems(data: unknown): string[] {
  if (!isRecord(data)) return ["manifest is not an object"];
  const problems: string[] = [];
  for (const key of ["name", "short_name", "start_url", "scope", "id", "display"]) {
    if (typeof data[key] !== "string" || data[key] === "") problems.push(`${key} is missing`);
  }
  for (const key of ["theme_color", "background_color"]) {
    const value = data[key];
    if (typeof value !== "string" || !/^#[0-9A-Fa-f]{6}$/u.test(value)) {
      problems.push(`${key} is not a #RRGGBB colour`);
    }
  }
  if (data["display"] !== "standalone") problems.push("display is not standalone");
  if ("serviceworker" in data) problems.push("manifest names a service worker (METRO-106)");
  const mentions = JSON.stringify(data).match(/offline/giu)?.length ?? 0;
  const description = typeof data["description"] === "string" ? data["description"] : "";
  if (mentions > 1 || (mentions === 1 && !description.includes(MANIFEST_OFFLINE_CLAIM)))
    problems.push("manifest makes an offline claim other than its description sentence");
  const icons = members(data, "icons", problems);
  const seen = new Set<string>();
  for (const icon of icons) {
    const size = typeof icon["sizes"] === "string" ? ICON_SIZES.exec(icon["sizes"]) : null;
    const purpose = icon["purpose"];
    if (typeof icon["src"] !== "string" || !icon["src"].startsWith("/"))
      problems.push("icon src is not a root path");
    if (size === null || size[1] !== size[2])
      problems.push(`icon ${String(icon["src"])} sizes is not square`);
    if (icon["type"] !== "image/png") problems.push(`icon ${String(icon["src"])} is not image/png`);
    if (typeof purpose !== "string" || !PURPOSES.has(purpose)) {
      problems.push(
        `icon ${String(icon["src"])} purpose is not exactly one of any, maskable, monochrome`,
      );
    } else seen.add(`${String(icon["sizes"])} ${purpose}`);
  }
  for (const [size, purpose] of REQUIRED_ICONS) {
    if (!seen.has(`${size} ${purpose}`)) problems.push(`no ${purpose} icon at ${size}`);
  }
  problems.push(...screenshotProblems(members(data, "screenshots", problems)));
  return problems;
}

const SCREENSHOT_TYPES = new Set(["image/png", "image/jpeg"]);

/**
 * planning#303: what Chrome's richer install UI shows (web.dev "How to add Richer Install UI"): PNG or JPEG, each
 * side 320 to 3840 px, the long side at most 2.3 times the short, one aspect ratio per form factor; desktop shows
 * only `wide` and Android ignores `wide`, so one of each. `label` is the accessible name (W3C Manifest App Information).
 */
function screenshotProblems(shots: readonly Record<string, unknown>[]): string[] {
  const problems: string[] = [];
  const ratios = new Map<string, Set<number>>();
  for (const shot of shots) {
    const before = problems.length;
    const src = String(shot["src"]);
    const size = typeof shot["sizes"] === "string" ? ICON_SIZES.exec(shot["sizes"]) : null;
    const [width, height] = [Number(size?.[1]), Number(size?.[2])];
    const form = shot["form_factor"];
    if (!src.startsWith("/")) problems.push("screenshot src is not a root path");
    if (typeof shot["type"] !== "string" || !SCREENSHOT_TYPES.has(shot["type"]))
      problems.push(`screenshot ${src} is not image/png or image/jpeg`);
    const fits = [width, height].every((side) => side >= 320 && side <= 3840);
    if (!fits || Math.max(width, height) > 2.3 * Math.min(width, height))
      problems.push(
        `screenshot ${src} sizes is not within 320 to 3840 px with sides at most 2.3 apart`,
      );
    if (form !== "narrow" && form !== "wide")
      problems.push(`screenshot ${src} form_factor is not narrow or wide`);
    if (typeof shot["label"] !== "string" || shot["label"] === "")
      problems.push(`screenshot ${src} has no label`);
    // Only a screenshot Chrome would show counts towards its form factor.
    if (problems.length === before && typeof form === "string")
      ratios.set(form, (ratios.get(form) ?? new Set()).add(width / height));
  }
  for (const form of ["narrow", "wide"]) {
    const seen = ratios.get(form);
    if (seen === undefined) problems.push(`no ${form} screenshot`);
    else if (seen.size > 1) problems.push(`${form} screenshots differ in aspect ratio`);
  }
  return problems;
}

/** Every icon and screenshot a manifest names with the size and type it declares. */
export function manifestFiles(data: unknown): ManifestFile[] {
  if (!isRecord(data)) return [];
  // A non-object entry is `manifestProblems`'s to report; here it names no file.
  const ignored: string[] = [];
  return [...members(data, "icons", ignored), ...members(data, "screenshots", ignored)].map(
    (entry) => ({
      src: String(entry["src"]),
      sizes: String(entry["sizes"]),
      type: String(entry["type"]),
    }),
  );
}

const args = process.argv.slice(2);
const cliDeps = { root: process.cwd(), log: console.log };
if (import.meta.main) process.exitCode = await cliMain(args, chromiumRasteriser, cliDeps);
