import { htmlPreloads } from "../scripts/gates/bundle-budget";
import { expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest } from "./stylesheets";

/** How long after the table and the entry are in the first screen's request may start (see the test). */
const SCREEN_SLACK_MS = 250;
/**
 * How long after the screen's chunk and the entry are in its h1 may appear. A boundary on the table adds about 560 ms
 * (planning#207) and fails this. A returning 300 ms hold on the first screen is caught deterministically by
 * `apps/web/src/AppRoutes.firstscreen.test.tsx` and by the throttled tripwire (planning#244): 200 ms here failed 10 of 10
 * loads on four local workers and 1 of 5 on one, because the entry's run and render alone take up to about 430 ms.
 */
const H1_SLACK_MS = 450;

/**
 * planning#207: the route table is a lazy chunk, but it must not add a serial network step before the first screen.
 * The built HTML preloads it (`scripts/build/route-table-preload.ts`): every browser checks that the served page
 * links it as `modulepreload`, which is what makes the browser fetch it before the entry runs. Chromium's preload
 * scanner then requests it in the same parse as the entry, before the entry has finished downloading, and that order
 * is checked there. WebKit issues a `modulepreload` only as parsing ends, so on a local server the entry can finish
 * downloading first (planning#207: 122 ms against 111 ms); the order is not a fixed fact there, and is not checked.
 */
test("planning#207 the route table chunk is requested from the HTML, before the entry runs and beside the first screen", async ({
  page,
  browserName,
}) => {
  // When the screen's h1 first appears, on the page's own clock: a gate that holds the screen back shows here.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      if (document.querySelector("main h1") === null) return;
      Reflect.set(window, "h1At", performance.now());
      observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  const manifest = builtManifest();
  const routes = manifest.get("src/routes.tsx")?.file;
  const nearby = manifest.get(NEARBY_SCREEN)?.file;
  const entryFile = manifest.get("index.html")?.file;
  if (routes === undefined || nearby === undefined || entryFile === undefined)
    throw new Error("The build has no entry, route table or Nearby chunk");
  const timing = await page.evaluate(
    (paths) => {
      const resources = performance
        .getEntriesByType("resource")
        .filter((item) => item instanceof PerformanceResourceTiming);
      const table = resources.find((item) => new URL(item.name).pathname === paths.routes);
      const screen = resources.find((item) => new URL(item.name).pathname === paths.nearby);
      const entry = resources.find((item) => new URL(item.name).pathname === paths.entry);
      return {
        tableStart: table?.startTime ?? null,
        tableEnd: table?.responseEnd ?? null,
        entryEnd: entry?.responseEnd ?? null,
        screenStart: screen?.startTime ?? null,
        screenEnd: screen?.responseEnd ?? null,
        h1At: Number(Reflect.get(window, "h1At")),
      };
    },
    { routes: `/${routes}`, nearby: `/${nearby}`, entry: `/${entryFile}` },
  );
  const html = await (await page.request.get("/")).text();
  expect(htmlPreloads(html)).toContain(routes);
  // planning#244: the home screen is preloaded with the table, so it arrives in the entry's request wave.
  expect(htmlPreloads(html)).toContain(nearby);
  expect(timing.tableStart, "the route table chunk was requested").not.toBeNull();
  expect(timing.screenEnd, "the Nearby chunk was requested").not.toBeNull();
  expect(timing.tableStart ?? Infinity).toBeLessThan(timing.screenEnd ?? -Infinity);
  // The timings below are Chromium's. WebKit issues the preload at the end of parsing (see above), and its first render
  // under Playwright varies by hundreds of milliseconds (h1 up to about 700 ms after the screen chunk, with no gate).
  if (browserName !== "chromium") return;
  // Requested by the HTML, beside the entry: before the entry has even finished downloading, so before it can run.
  expect(timing.tableStart ?? Infinity).toBeLessThan(timing.entryEnd ?? -Infinity);
  // The first screen is requested soon after both the table and the entry are in: the entry must still be parsed and
  // run (about 20 ms on a desktop, about 220 ms at a 6x CPU slowdown), so the slack is wider than that, and a
  // Suspense gate on the table (React holds a revealed boundary back about 300 ms) still fails it. Measured on
  // planning#207: 20 to 28 ms with the early start, 325 ms with the gate.
  const ready = Math.max(timing.tableEnd ?? Infinity, timing.entryEnd ?? Infinity);
  expect(timing.screenStart ?? Infinity).toBeLessThan(ready + SCREEN_SLACK_MS);
  // planning#244: the home screen is requested from the HTML too, before the entry has finished downloading.
  expect(timing.screenStart ?? Infinity).toBeLessThan(timing.entryEnd ?? -Infinity);
  // And the screen is drawn soon after its chunk and the entry are in, not held back behind a boundary. Since the
  // screen is preloaded (planning#244), its chunk is in before the entry has run, so the anchor is the later of the two.
  expect(timing.h1At).toBeLessThan(
    Math.max(timing.screenEnd ?? Infinity, timing.entryEnd ?? Infinity) + H1_SLACK_MS,
  );
});
