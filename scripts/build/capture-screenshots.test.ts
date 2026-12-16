import { TRIP_PATH, captureScreenshots } from "./capture-screenshots.ts";
import type { CaptureBrowser } from "./capture-screenshots.ts";

/** planning#303: the capture with a fake browser: sizes from the manifest, ids only, nothing leaves the origin. */
test("captures each manifest screenshot at its declared size from the trip path, and aborts other origins", async () => {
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
              return Promise.resolve();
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
    close: () => Promise.resolve(),
  };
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
