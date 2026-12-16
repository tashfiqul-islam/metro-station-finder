import { baselineDataset } from "../packages/core/src/stations/dataset.ts";
import { ROUTE_SCREENS } from "../scripts/build/route-table-preload";
import { htmlPreloads } from "../scripts/gates/bundle-budget";
import { expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { builtManifest } from "./stylesheets";

/** Every route of the app, with its title and the h1 its prerendered page paints (planning#300). */
const ROUTES = [
  { path: "/", title: "Nearest Metro station", h1: "Nearest Metro station" },
  { path: "/fare", title: "Route and fare", h1: "Route and fare" },
  { path: "/line", title: "Line 6", h1: "Line 6" },
  { path: "/settings", title: "Settings", h1: "Settings" },
  { path: "/station", title: "Station", h1: "Station" },
] as const;

test("planning#300 the route list here is the build's: every route with a screen module has a case", () => {
  expect(ROUTES.map(({ path }) => path)).toEqual(Object.keys(ROUTE_SCREENS));
});

for (const { path, title, h1 } of ROUTES)
  test(`planning#300 ${path} is served prerendered with its own title and URL, preloads no other screen and hydrates`, async ({
    page,
  }) => {
    const html = await (await page.request.get(path)).text();
    // An unresolved Vite placeholder is requested as a URL and answered with the SPA page (the audit's font 307).
    expect(html).not.toContain("__VITE_ASSET__");
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="https?://[^"/]+${path}" />`, "u"));
    expect(html).toMatch(
      new RegExp(`<meta property="og:url" content="https?://[^"/]+${path}" />`, "u"),
    );
    expect(html).not.toContain('<div id="root"></div>');
    // Each linked or preloaded file is the entry's, the route table's or this route's screen's, never another screen's.
    const manifest = builtManifest();
    const screens = manifest.get("src/routes.tsx")?.dynamicImports ?? [];
    const ownScreen = screens.find((key) => ROUTE_SCREENS[path]?.test(key) === true);
    expect(ownScreen, `the build's screen of ${path}`).toBeDefined();
    const linked = new Set(htmlPreloads(html));
    for (const other of screens.filter((key) => key !== ownScreen)) {
      const file = manifest.get(other)?.file ?? "";
      expect(linked.has(file), `${path} preloads ${other}`).toBe(false);
    }
    expect(linked.has(manifest.get(ownScreen ?? "")?.file ?? "")).toBe(true);

    // The painted page hydrates with no mismatch: the fixture fails the test on the recoverable error one would log.
    await installMapsStub(page);
    await page.goto(path);
    await screenReady(page);
    await expect(page.getByRole("heading", { level: 1, name: h1, exact: true })).toBeVisible();
    await expect(page).toHaveTitle(title);
  });

test("planning#305 every station has its own prerendered page with its name, title and URL", async ({
  page,
}) => {
  for (const { id, name } of baselineDataset.stations) {
    const path = `/station/${id}`;
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html, path).toContain(`<title>${name} station</title>`);
    expect(html, path).toMatch(
      new RegExp(`<link rel="canonical" href="https?://[^"/]+${path}" />`, "u"),
    );
    expect(html, path).toMatch(
      new RegExp(`<meta property="og:url" content="https?://[^"/]+${path}" />`, "u"),
    );
    expect(html, path).toContain(`<div id="root" data-page="${path}">`);
    expect(html, path).toContain(`<h1 class="detail-head__name">${name}</h1>`);
  }
});

test("planning#305 a station's page hydrates without a mismatch and keeps its painted heading", async ({
  page,
}) => {
  await installMapsStub(page);
  await page.goto("/station/farmgate");
  const painted = await page.locator("main h1").elementHandle();
  await screenReady(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Farmgate", exact: true }),
  ).toBeVisible();
  await expect(page).toHaveTitle("Farmgate station");
  // Hydration adopts the painted node; a render afresh would have replaced it.
  expect(await page.evaluate((node) => node?.isConnected, painted)).toBe(true);
});
