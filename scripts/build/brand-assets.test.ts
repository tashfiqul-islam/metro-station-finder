import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { isRecord } from "../lib/guards.ts";
import { BRAND_DIR, LOCK_FILE, PUBLIC_DIR, brandLock } from "./brand-lock.ts";

/**
 * METRO-107: the committed brand and install assets, checked as the repository holds them (files only, no browser).
 * `assets.lock.json` pins every master and output byte for byte; the tests below check what a deliberate change
 * must still respect: sizes, the manifest's icon and screenshot set, and nothing leaking into the app.
 */
const root = join(import.meta.dir, "..", "..");
const publicDir = join(root, PUBLIC_DIR);
const brandDir = join(root, BRAND_DIR);

const walk = (directory: string): string[] =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? walk(join(directory, entry.name))
      : [relative(publicDir, join(directory, entry.name)).replaceAll("\\", "/")],
  );
const bytes = (name: string): Uint8Array => readFileSync(join(publicDir, name));
const manifest: unknown = JSON.parse(readFileSync(join(publicDir, "manifest.webmanifest"), "utf8"));
const view = (data: Uint8Array): DataView =>
  new DataView(data.buffer, data.byteOffset, data.byteLength);
/** Width and height from a PNG's IHDR chunk; null when the bytes are not a PNG. */
const pngSize = (png: Uint8Array): string | null =>
  view(png).getUint32(0) === 0x89_50_4e_47
    ? `${view(png).getUint32(16)}x${view(png).getUint32(20)}`
    : null;
/** The icons and screenshots the manifest names, each with its declared `sizes` and `type`. */
const manifestEntries = (): Record<string, unknown>[] =>
  isRecord(manifest)
    ? [manifest["icons"], manifest["screenshots"]].flatMap((list) =>
        Array.isArray(list) ? list.filter(isRecord) : [],
      )
    : [];

/**
 * Size cap per shipped file, in bytes: about 20 percent above the committed size, so a re-export that
 * balloons fails, and a new file in public/ must be listed here on purpose (no stray image, no font).
 */
const CAPS: Record<string, number> = {
  _headers: 2_000,
  ".assetsignore": 100,
  "apple-touch-icon.png": 22_000,
  "favicon.ico": 4_500,
  "favicon.svg": 1_200,
  "icons/icon-192.png": 30_000,
  "icons/icon-512.png": 165_000,
  "icons/icon-maskable-192.png": 13_000,
  "icons/icon-maskable-512.png": 110_000,
  "icons/icon-monochrome-512.png": 10_000,
  // METRO-105: third-party notices (fonts, icons) and the pre-paint theme script; fonts stay in src/, hashed.
  "licenses.txt": 14_500,
  "manifest.webmanifest": 2_000,
  // METRO-122: the 1200 x 630 share image; planning#348 m11 quantized it to 256 colours (164,703 bytes, from 503,569).
  "og/og-default.png": 200_000,
  "robots.txt": 200,
  // planning#303: the manifest screenshots, captured from the built app (docs/product/brand.md).
  "screenshots/fare-narrow.png": 72_000,
  "screenshots/fare-wide.png": 160_000,
  "theme-boot.js": 600,
};

describe("brand assets on disk (METRO-107)", () => {
  test("every file in public/ is expected and under its size cap", () => {
    const files = walk(publicDir);
    expect(new Set(files)).toEqual(new Set(Object.keys(CAPS)));
    for (const file of files) {
      expect(statSync(join(publicDir, file)).size, file).toBeLessThanOrEqual(CAPS[file] ?? 0);
    }
  });

  test("the manifest names the five icon purposes and one narrow and one wide screenshot, each a PNG of its declared size", () => {
    const entries = manifestEntries();
    expect(
      entries.map(
        (entry) => `${String(entry["sizes"])} ${String(entry["purpose"] ?? entry["form_factor"])}`,
      ),
    ).toEqual([
      "192x192 any",
      "512x512 any",
      "192x192 maskable",
      "512x512 maskable",
      "512x512 monochrome",
      // planning#303: Chrome's richer install UI shows `wide` on desktop and `narrow` on phones.
      "390x844 narrow",
      "1280x800 wide",
    ]);
    for (const entry of entries) {
      const src = String(entry["src"]);
      expect(entry["type"], src).toBe("image/png");
      expect(pngSize(bytes(src.slice(1))), src).toBe(String(entry["sizes"]));
    }
    expect(isRecord(manifest) && manifest["display"]).toBe("standalone");
    // What installability needs: non-empty names and URLs, #RRGGBB colours, root-path files, labelled screenshots.
    const fields = isRecord(manifest) ? manifest : {};
    for (const key of ["name", "short_name", "start_url", "scope", "id"])
      expect(typeof fields[key] === "string" && fields[key] !== "", key).toBe(true);
    for (const key of ["theme_color", "background_color"])
      expect(String(fields[key]), key).toMatch(/^#[0-9A-Fa-f]{6}$/u);
    for (const entry of entries) expect(String(entry["src"])).toMatch(/^\/[^/]/u);
    for (const entry of entries.filter((item) => "form_factor" in item))
      expect(
        (typeof entry["label"] === "string" ? entry["label"] : "").trim(),
        String(entry["src"]),
      ).not.toBe("");
    expect(isRecord(manifest) && "serviceworker" in manifest).toBe(false);
  });

  test("the offline claim appears only in the manifest description, and only because the worker is in the build", () => {
    for (const file of ["robots.txt", "favicon.svg"]) {
      expect(readFileSync(join(publicDir, file), "utf8"), file).not.toMatch(/offline/iu);
    }
    // The manifest carries exactly one mention, the description sentence.
    const text = readFileSync(join(publicDir, "manifest.webmanifest"), "utf8");
    expect(text.match(/offline/giu)).toHaveLength(1);
    expect(isRecord(manifest) && manifest["description"]).toMatch(
      / Stations and fares work offline\.$/u,
    );
    // Backed by the worker, wired end to end: the build step is a Vite plugin, the app starts the registration (from
    // its start-up chunk, which app.tsx loads after its first commit, load and idle; planning#244, planning#294).
    // (The earlier version of this test only checked that the worker files exist, which proved nothing; the real
    // proof that the worker is built and registered is the built-output test in `e2e/station-picker.e2e.ts`.)
    expect(readFileSync(join(root, "apps/web/vite.config.ts"), "utf8")).toContain(
      "serviceWorkerPlugin({",
    );
    expect(readFileSync(join(root, "apps/web/src/app.tsx"), "utf8")).toContain(
      "useEffect(startAfterIdle, ONCE);",
    );
    // Never from the entry too: it would race hydration again (planning#294) and start the chunk twice.
    expect(readFileSync(join(root, "apps/web/src/main.tsx"), "utf8")).not.toContain(
      "startAfterIdle",
    );
    expect(readFileSync(join(root, "apps/web/src/deferred-start.ts"), "utf8")).toContain(
      'import("./startup")',
    );
    expect(readFileSync(join(root, "apps/web/src/startup.ts"), "utf8")).toContain(
      "startServiceWorker(enabled, now);",
    );
    for (const entry of readdirSync(brandDir).filter((name) => name.endsWith(".svg"))) {
      expect(readFileSync(join(brandDir, entry), "utf8"), entry).not.toMatch(/offline/iu);
    }
  });

  test("the committed masters and outputs agree with assets.lock.json, byte for byte", () => {
    expect(readFileSync(join(brandDir, LOCK_FILE), "utf8")).toBe(brandLock(root));
  });

  test("the share image master is 1200 x 630 vector shapes only, in the approved palette (METRO-122)", () => {
    const svg = readFileSync(join(brandDir, "og-default.svg"), "utf8");
    expect(svg).toContain('width="1200" height="630" viewBox="0 0 1200 630"');
    // Text is outlined paths, and nothing is fetched, filtered, masked or referenced.
    expect(svg).not.toMatch(
      /<(?:text|tspan|image|use|filter|mask|pattern|foreignObject|style|script|font)[\s>]|xlink|data:|url\((?!#)/iu,
    );
    // Every colour is a token (#060A0A #F2F3F5 #9AA0AB #3FD5C8 #8CC8FF #1D6FB8 #141619 #075760 #101215),
    // the preview pane #1A1D21, or one of the three documented non-tokens (#020404 #000000 #FFFFFF).
    const allowed = new Set([
      "#060A0A",
      "#F2F3F5",
      "#9AA0AB",
      "#3FD5C8",
      "#8CC8FF",
      "#1D6FB8",
      "#141619",
      "#075760",
      "#101215",
      "#1A1D21",
      "#020404",
      "#000000",
      "#FFFFFF",
    ]);
    const used = new Set((svg.match(/#[0-9A-Fa-f]{3,8}\b/gu) ?? []).map((c) => c.toUpperCase()));
    expect([...used].filter((colour) => !allowed.has(colour))).toEqual([]);
    expect(svg).not.toMatch(/offline/iu);
  });

  test("the apple-touch icon, the share image and the three favicon.ico images have their pixel sizes", () => {
    expect(pngSize(bytes("apple-touch-icon.png"))).toBe("180x180");
    expect(pngSize(bytes("og/og-default.png"))).toBe("1200x630");
    // PNG-in-ICO: each directory entry claims a size and points at a PNG that must really have it.
    const ico = view(bytes("favicon.ico"));
    expect(ico.getUint16(4, true)).toBe(3);
    const inner = [0, 1, 2].map((index) => {
      const entry = 6 + 16 * index;
      const start = ico.getUint32(entry + 12, true);
      const png = bytes("favicon.ico").subarray(start, start + ico.getUint32(entry + 8, true));
      return [`${ico.getUint8(entry)}x${ico.getUint8(entry + 1)}`, pngSize(png)];
    });
    expect(inner).toEqual([
      ["16x16", "16x16"],
      ["32x32", "32x32"],
      ["48x48", "48x48"],
    ]);
  });

  test("nothing in the app source reaches a brand asset, so none can enter the first-visit bundle", () => {
    const sources = readdirSync(join(root, "apps/web/src"), { recursive: true, encoding: "utf8" })
      .filter((name) => /\.(ts|tsx|css)$/u.test(name))
      .map((name) => readFileSync(join(root, "apps/web/src", name), "utf8"));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      // A reach into apps/web/brand, a root-path asset URL, the manifest, or a raster file.
      expect(source).not.toMatch(
        /\.\.\/brand\/|["'(]\/(?:icons|screenshots)\/|manifest\.webmanifest|\.(?:png|ico|webp)["')]/u,
      );
    }
  });
});

describe("index.html head (METRO-107)", () => {
  const html = readFileSync(join(root, "apps/web/index.html"), "utf8");

  test("links the favicons, apple-touch icon and manifest, all same-origin and all present", () => {
    for (const rel of [
      '<link rel="icon" href="/favicon.ico" sizes="48x48" />',
      '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />',
      '<link rel="apple-touch-icon" href="/apple-touch-icon.png" />',
      '<link rel="manifest" href="/manifest.webmanifest" />',
    ]) {
      expect(html).toContain(rel);
    }
    for (const [, href] of html.matchAll(
      /<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"/gu,
    )) {
      expect(statSync(join(publicDir, (href ?? "").slice(1))).isFile(), href).toBe(true);
    }
    // The only absolute URLs are the canonical, og:url and og:image tags, written as the origin token that
    // `scripts/build/site-origin.ts` fills in (checked in `scripts/build/site-origin.test.ts`); the page itself names none.
    expect(html).not.toMatch(/(?:src|href|content)="https?:\/\//u);
  });

  test("sets a light and a dark theme colour by media query, each naming its scheme and its own colour (METRO-119)", () => {
    const tags = [...html.matchAll(/<meta\s+name="theme-color"[^>]*>/gu)].map((match) => match[0]);
    expect(tags).toHaveLength(2);
    for (const [scheme, colour] of [
      ["light", "#F2F6F6"],
      ["dark", "#060A0A"],
    ] as const) {
      const tag = tags.find((candidate) => candidate.includes(`data-scheme="${scheme}"`)) ?? "";
      expect(tag).toContain(`content="${colour}"`);
      expect(tag).toContain(`media="(prefers-color-scheme: ${scheme})"`);
      // theme-boot.js overwrites content for a chosen theme; theme.ts restores System from data-system.
      expect(tag).toContain(`data-system="${colour}"`);
    }
  });

  /** The theme-color tag that names this scheme. */
  const tagFor = (scheme: string): string =>
    [...html.matchAll(/<meta\s+name="theme-color"[^>]*>/gu)]
      .map((match) => match[0].toLowerCase())
      .find((tag) => tag.includes(`data-scheme="${scheme}"`)) ?? "";

  test("the theme colours are the page background tokens in all three places they are defined (METRO-119)", () => {
    const tokens = readFileSync(join(root, "apps/web/src/styles/tokens.css"), "utf8").toLowerCase();
    const bg = (block: RegExp): string | undefined =>
      new RegExp(`${block.source}[^}]*?--color-bg:\\s*(#[0-9a-f]{6})`, "u").exec(tokens)?.[1];
    const light = bg(/:root\s*\{/u);
    const forcedDark = bg(/:root\[data-theme="dark"\]\s*\{/u);
    // The System-on-a-dark-OS block: the third place the dark background is written.
    const systemDark = bg(
      /@media \(prefers-color-scheme: dark\)\s*\{\s*:root:not\(\[data-theme\]\)\s*\{/u,
    );
    expect(forcedDark).toBe(systemDark);
    expect(tagFor("light")).toContain(`content="${light ?? "missing"}"`);
    expect(tagFor("dark")).toContain(`content="${systemDark ?? "missing"}"`);
    expect([light, forcedDark, systemDark]).toEqual(["#f2f6f6", "#060a0a", "#060a0a"]);
  });

  test("adds no inline style or script, so the CSP is unchanged", () => {
    expect(html).not.toMatch(/<style|style="|<script(?![^>]*\bsrc=)/u);
  });
});
