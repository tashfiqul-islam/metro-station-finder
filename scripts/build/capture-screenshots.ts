import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";
import { MANIFEST, PUBLIC_DIR } from "./build-brand-assets.ts";

/**
 * planning#303: captures the manifest `screenshots` from the real app. Run it against a served build:
 * `bun run build`, then `bun run --cwd apps/web preview`, then
 * `bun run scripts/build/capture-screenshots.ts http://127.0.0.1:<port>`.
 * It shows Route and fare for a trip named by station ids only (no position, no place text), in the light theme with
 * reduced motion, and lets no request leave the app's origin, so nothing reaches Google. The files are committed;
 * the sizes and types are checked by `brand-assets.test.ts` without a browser.
 */
export const TRIP_PATH = "/fare?from=uttara-north&to=motijheel";

/** The slice of Playwright the capture uses, so a test can stand in for Chromium. */
interface Route {
  request(): { url(): string };
  continue(): Promise<void>;
  abort(): Promise<void>;
}
interface CapturePage {
  goto(url: string): Promise<unknown>;
  waitForSelector(selector: string): Promise<unknown>;
  evaluate(expression: string): Promise<unknown>;
  screenshot(): Promise<Uint8Array>;
}
interface CaptureContext {
  route(pattern: string, handler: (route: Route) => Promise<void>): Promise<void>;
  newPage(): Promise<CapturePage>;
  close(): Promise<void>;
}
export interface CaptureBrowser {
  newContext(options: {
    viewport: { width: number; height: number };
    colorScheme: "light";
    reducedMotion: "reduce";
    serviceWorkers: "block";
  }): Promise<CaptureContext>;
  close(): Promise<void>;
}

const SIZES = /^(\d+)x(\d+)$/u;

/** Captures every manifest screenshot from `origin`; returns the PNG bytes by path under public/. */
export async function captureScreenshots(
  browser: CaptureBrowser,
  origin: string,
): Promise<Map<string, Uint8Array>> {
  const base = new URL(origin);
  const out = new Map<string, Uint8Array>();
  for (const shot of MANIFEST.screenshots) {
    const size = SIZES.exec(shot.sizes);
    if (size === null) throw new Error(`${shot.src} has no WxH sizes`);
    const context = await browser.newContext({
      viewport: { width: Number(size[1]), height: Number(size[2]) },
      colorScheme: "light",
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    try {
      await context.route("**/*", (route) =>
        new URL(route.request().url()).origin === base.origin ? route.continue() : route.abort(),
      );
      const page = await context.newPage();
      await page.goto(new URL(TRIP_PATH, base).href);
      await page.waitForSelector(".ticket");
      await page.evaluate("document.fonts.ready.then(() => true)");
      out.set(shot.src.slice(1), await page.screenshot());
    } finally {
      await context.close();
    }
  }
  return out;
}

/** Finds `chromium.launch` in Playwright, loaded by a variable name as brand-chromium.ts does (its typings need the DOM lib). Nothing is launched here. */
export async function loadLauncher(
  specifier = "@playwright/test",
): Promise<() => Promise<CaptureBrowser>> {
  const loaded: unknown = await import(specifier);
  const chromium = isRecord(loaded) ? loaded["chromium"] : undefined;
  const launch = isRecord(chromium) ? chromium["launch"] : undefined;
  if (typeof launch !== "function")
    throw new TypeError(`${specifier} does not export chromium.launch`);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- checked above; the slice used is CaptureBrowser
  return () => (launch as () => Promise<CaptureBrowser>).call(chromium);
}

export const USAGE = "Usage: capture-screenshots.ts <origin of a served build>";

/** The command line: opens the browser, writes each screenshot under public/ and always closes it. Returns the exit code. */
export async function captureMain(
  args: readonly string[],
  open: () => Promise<CaptureBrowser>,
  deps: { readonly root: string; readonly log: (line: string) => void },
): Promise<number> {
  const origin = args[0];
  if (origin === undefined) {
    deps.log(USAGE);
    return 2;
  }
  const browser = await open();
  try {
    for (const [name, bytes] of await captureScreenshots(browser, origin)) {
      const path = join(resolve(deps.root), PUBLIC_DIR, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      deps.log(`Wrote ${PUBLIC_DIR}/${name}`);
    }
    return 0;
  } finally {
    await browser.close();
  }
}

/** The repository root, from this file's location, so a run from any working directory writes the same files. */
export const CLI_ROOT = join(import.meta.dirname, "..", "..");
const cliDeps = { root: CLI_ROOT, log: console.log };
if (import.meta.main)
  process.exitCode = await captureMain(process.argv.slice(2), await loadLauncher(), cliDeps);
