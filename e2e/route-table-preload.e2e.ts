import { htmlPreloads } from "../scripts/gates/bundle-budget";
import { expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest } from "./stylesheets";

/** How long after the table and the entry are in the first screen's request may start (see the test). */
const SCREEN_SLACK_MS = 250;
/**
 * How long after the screen's chunk and the entry are in its h1 may appear. React's 300 ms hold on a boundary around
 * the route table would exceed it; a loaded machine needs up to about 430 ms without one.
 */
const H1_SLACK_MS = 450;

/**
 * The route table is a lazy chunk that must add no network step before the first screen: the built HTML preloads it.
 * Only Chromium requests it before the entry has finished downloading; WebKit starts a `modulepreload` when parsing
 * ends, so the order is not checked there.
 */
test("The route table chunk is requested from the HTML, before the entry runs and beside the first screen", async ({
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
  // The home screen is preloaded with the table.
  expect(htmlPreloads(html)).toContain(nearby);
  expect(timing.tableStart, "the route table chunk was requested").not.toBeNull();
  expect(timing.screenEnd, "the Nearby chunk was requested").not.toBeNull();
  expect(timing.tableStart ?? Infinity).toBeLessThan(timing.screenEnd ?? -Infinity);
  // Request order and render times are steady enough to check in Chromium only.
  if (browserName !== "chromium") return;
  // Requested by the HTML, beside the entry: before the entry has even finished downloading, so before it can run.
  expect(timing.tableStart ?? Infinity).toBeLessThan(timing.entryEnd ?? -Infinity);
  // The first screen is requested soon after both the table and the entry are in. The slack leaves room for a slow
  // processor to run the entry, and is less than React's 300 ms hold on a boundary around the table.
  const ready = Math.max(timing.tableEnd ?? Infinity, timing.entryEnd ?? Infinity);
  expect(timing.screenStart ?? Infinity).toBeLessThan(ready + SCREEN_SLACK_MS);
  // The home screen is requested from the HTML too, before the entry has finished downloading.
  expect(timing.screenStart ?? Infinity).toBeLessThan(timing.entryEnd ?? -Infinity);
  // And the screen is drawn soon after its chunk and the entry are in, not held back behind a boundary.
  expect(timing.h1At).toBeLessThan(
    Math.max(timing.screenEnd ?? Infinity, timing.entryEnd ?? Infinity) + H1_SLACK_MS,
  );
});
