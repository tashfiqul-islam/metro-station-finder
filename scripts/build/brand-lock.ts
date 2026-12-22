import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The brand and install assets in `apps/web/public/` are committed files, drawn from the SVG masters in
 * `apps/web/brand/` (docs/product/brand.md). The lock pins the SHA-256 of every master and every output, so a
 * master edited without new outputs, or a swapped or hand-edited output, fails `brand-assets.test.ts`
 * (planning#340 replaced the Chromium regenerator with this). After a deliberate change:
 * `bun scripts/build/brand-lock.ts --write`.
 */
export const BRAND_DIR = "apps/web/brand";
export const PUBLIC_DIR = "apps/web/public";
export const LOCK_FILE = "assets.lock.json";

/** Every file in public/ that is drawn from a master; the rest of public/ (headers, licenses, theme script) is hand-written. */
export const OUTPUTS = [
  "apple-touch-icon.png",
  "favicon.ico",
  "favicon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-192.png",
  "icons/icon-maskable-512.png",
  "icons/icon-monochrome-512.png",
  "manifest.webmanifest",
  "og/og-default.png",
  "robots.txt",
  "screenshots/fare-narrow.png",
  "screenshots/fare-wide.png",
] as const;

/** The lock text for the files under `root`; names sort by code unit, so it is the same on every machine. */
export function brandLock(root: string): string {
  const hashes = (directory: string, names: readonly string[]): Record<string, string> => {
    const sorted = [...names];
    sorted.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return Object.fromEntries(
      sorted.map((name) => [
        name,
        createHash("sha256")
          .update(readFileSync(join(root, directory, name)))
          .digest("hex"),
      ]),
    );
  };
  const masters = readdirSync(join(root, BRAND_DIR)).filter((name) => name.endsWith(".svg"));
  const lock = { sources: hashes(BRAND_DIR, masters), outputs: hashes(PUBLIC_DIR, OUTPUTS) };
  return `${JSON.stringify(lock, null, 2)}\n`;
}

if (import.meta.main) {
  if (process.argv[2] !== "--write") throw new Error("Usage: brand-lock.ts --write");
  writeFileSync(join(BRAND_DIR, LOCK_FILE), brandLock("."));
}
