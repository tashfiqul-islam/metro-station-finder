import { expect, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest } from "./stylesheets";

/**
 * planning#207: the route table is a lazy chunk, but it must not add a serial network step before the first screen.
 * The built HTML preloads it (`scripts/build/route-table-preload.ts`), so its request starts while the HTML is
 * still being parsed: before `domInteractive`, which is before any module script, the entry included, can run. A
 * table fetched by the entry's `import()` would start after that, and this test would fail.
 */
test("planning#207 the route table chunk is requested from the HTML, before the entry runs and beside the first screen", async ({
  page,
}) => {
  await installMapsStub(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  const manifest = builtManifest();
  const routes = manifest.get("src/routes.tsx")?.file;
  const nearby = manifest.get(NEARBY_SCREEN)?.file;
  if (routes === undefined || nearby === undefined)
    throw new Error("The build has no route table or Nearby chunk");
  const timing = await page.evaluate(
    (paths) => {
      const resources = performance
        .getEntriesByType("resource")
        .filter((item) => item instanceof PerformanceResourceTiming);
      const navigation = performance
        .getEntriesByType("navigation")
        .find((item) => item instanceof PerformanceNavigationTiming);
      const table = resources.find((item) => new URL(item.name).pathname === paths.routes);
      const screen = resources.find((item) => new URL(item.name).pathname === paths.nearby);
      return {
        domInteractive: navigation?.domInteractive ?? null,
        tableStart: table?.startTime ?? null,
        screenEnd: screen?.responseEnd ?? null,
      };
    },
    { routes: `/${routes}`, nearby: `/${nearby}` },
  );
  expect(timing.tableStart, "the route table chunk was requested").not.toBeNull();
  expect(timing.screenEnd, "the Nearby chunk was requested").not.toBeNull();
  expect(timing.tableStart ?? Infinity).toBeLessThan(timing.domInteractive ?? -Infinity);
  expect(timing.tableStart ?? Infinity).toBeLessThan(timing.screenEnd ?? -Infinity);
});
