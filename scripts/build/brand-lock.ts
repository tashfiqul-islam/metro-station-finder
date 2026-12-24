import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The committed brand assets in `apps/web/public/` are drawn from the SVG masters in `apps/web/brand/`
 * (docs/product/brand.md). The lock pins the SHA-256 of each, so an edited master without new outputs fails the
 * tests. After a deliberate change: `bun scripts/build/brand-lock.ts --write`.
 */
export const BRAND_DIR = "apps/web/brand";
export const PUBLIC_DIR = "apps/web/public";
export const LOCK_FILE = "assets.lock.json";

/** Every file in public/ that is drawn from a master; the rest is hand-written. */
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

/** Process entry: `--write` pins the files as they are now. */
export function brandLockMain(args: readonly string[], root = "."): void {
  if (args[0] !== "--write") throw new Error("Usage: brand-lock.ts --write");
  writeFileSync(join(root, BRAND_DIR, LOCK_FILE), brandLock(root));
}

if (import.meta.main) brandLockMain(process.argv.slice(2));
