import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

import { expectRejection } from "../lib/test-support.ts";
import { PUBLIC_DIR } from "./build-brand-assets.ts";
import {
  CLI_ROOT,
  TRIP_PATH,
  USAGE,
  captureMain,
  captureScreenshots,
  loadLauncher,
} from "./capture-screenshots.ts";
import type { CaptureBrowser } from "./capture-screenshots.ts";

const neverOpen = (): Promise<CaptureBrowser> => Promise.reject(new Error("must not open"));

/** A browser that records what the capture asked of it; `fail` makes the page's goto throw. */
function fakeBrowser(fail = false) {
  const calls: string[] = [];
  const routed: string[] = [];
  const browser: CaptureBrowser = {
    newContext: (options) => {
      calls.push(
        `context ${options.viewport.width}x${options.viewport.height} ${options.colorScheme}`,
      );
      return Promise.resolve({
        route: async (_pattern, handler) => {
          for (const url of ["http://127.0.0.1:9/assets/a.js", "https://maps.googleapis.com/x"]) {
            await handler({
              request: () => ({ url: () => url }),
              continue: () => {
                routed.push(`continue ${url}`);
                return Promise.resolve();
              },
              abort: () => {
                routed.push(`abort ${url}`);
                return Promise.resolve();
              },
            });
          }
        },
        newPage: () =>
          Promise.resolve({
            goto: (url: string) => {
              calls.push(`goto ${url}`);
              return fail ? Promise.reject(new Error("no server")) : Promise.resolve();
            },
            waitForSelector: () => Promise.resolve(),
            evaluate: () => Promise.resolve(true),
            screenshot: () => Promise.resolve(new Uint8Array([1])),
          }),
        close: () => {
          calls.push("close");
          return Promise.resolve();
        },
      });
    },
    close: () => {
      calls.push("browser close");
      return Promise.resolve();
    },
  };
  return { browser, calls, routed };
}

/** planning#303: the capture with a fake browser: sizes from the manifest, ids only, nothing leaves the origin. */
test("captures each manifest screenshot at its declared size from the trip path, and aborts other origins", async () => {
  const { browser, calls, routed } = fakeBrowser();
  const files = await captureScreenshots(browser, "http://127.0.0.1:9");
  expect([...files.keys()]).toEqual(["screenshots/fare-narrow.png", "screenshots/fare-wide.png"]);
  expect(calls).toEqual([
    "context 390x844 light",
    `goto http://127.0.0.1:9${TRIP_PATH}`,
    "close",
    "context 1280x800 light",
    `goto http://127.0.0.1:9${TRIP_PATH}`,
    "close",
  ]);
  expect(new Set(routed)).toEqual(
    new Set(["continue http://127.0.0.1:9/assets/a.js", "abort https://maps.googleapis.com/x"]),
  );
  // Station ids only: nothing in the path looks like a position.
  expect(TRIP_PATH).not.toMatch(/\d/u);
});

describe("captureMain", () => {
  test("without an origin it prints the usage, opens no browser and exits 2", async () => {
    const lines: string[] = [];
    expect(await captureMain([], neverOpen, { root: ".", log: (line) => lines.push(line) })).toBe(
      2,
    );
    expect(lines).toEqual([USAGE]);
  });

  test("writes each screenshot under public/, logs it and closes the browser", async () => {
    const root = await mkdtemp(join(tmpdir(), "metro-shots-"));
    try {
      const { browser, calls } = fakeBrowser();
      const lines: string[] = [];
      const code = await captureMain(["http://127.0.0.1:9"], () => Promise.resolve(browser), {
        root,
        log: (line) => lines.push(line),
      });
      expect(code).toBe(0);
      expect(lines).toEqual([
        `Wrote ${PUBLIC_DIR}/screenshots/fare-narrow.png`,
        `Wrote ${PUBLIC_DIR}/screenshots/fare-wide.png`,
      ]);
      const written = await readFile(join(root, PUBLIC_DIR, "screenshots/fare-wide.png"));
      expect([...written]).toEqual([1]);
      expect(calls.at(-1)).toBe("browser close");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test("closes the browser even when the capture throws", async () => {
    const { browser, calls } = fakeBrowser(true);
    const run = captureMain(["http://127.0.0.1:9"], () => Promise.resolve(browser), {
      root: ".",
      log: () => {},
    });
    await expectRejection(run, "no server");
    expect(calls.at(-1)).toBe("browser close");
  });
});

describe("loadLauncher", () => {
  test("finds chromium.launch in Playwright without launching a browser", async () => {
    expect(typeof (await loadLauncher())).toBe("function");
  });

  test("the launcher it returns calls chromium.launch on chromium", async () => {
    const dir = await mkdtemp(join(tmpdir(), "metro-launcher-"));
    try {
      const fake = join(dir, "fake-playwright.ts");
      await writeFile(
        fake,
        "export const chromium = { name: 'fake', launch() { return Promise.resolve(this.name); } };\n",
      );
      // The fake's launch answers its own name, not a browser: read as unknown.
      const launched: unknown = await (await loadLauncher(fake))();
      expect(launched).toBe("fake");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("refuses a module that has no chromium.launch", async () => {
    await expectRejection(loadLauncher("node:path"), "node:path does not export chromium.launch");
  });
});

describe("CLI_ROOT", () => {
  test("planning#304 is the repository root found from the script's location, not the working directory", async () => {
    expect(isAbsolute(CLI_ROOT)).toBe(true);
    const manifest = await readFile(join(CLI_ROOT, PUBLIC_DIR, "manifest.webmanifest"), "utf8");
    expect(manifest).toContain('"screenshots"');
  });
});
