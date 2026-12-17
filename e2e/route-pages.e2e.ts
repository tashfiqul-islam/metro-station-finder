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

test("planning#306 fare pair pages are served prerendered with their ticket and URL: each station once as From and once as To", async ({
  page,
}) => {
  // The build fails when any of the 240 pages is missing (`missingFarePages`), and the built-files check in
  // `station-picker.e2e.ts` reads every one. Served, 16 pairs here: each station to the next one along the line and
  // the last back to the first, so each station is a From and a To once, and one pair spans the whole line.
  const { stations } = baselineDataset;
  const pairs = stations.flatMap((from, index) => {
    const to = stations[(index + 1) % stations.length];
    return to === undefined ? [] : [[from, to] as const];
  });
  expect(pairs).toHaveLength(16);
  for (const [from, to] of pairs) {
    const path = `/fare/${from.id}/${to.id}`;
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html, path).toContain("<title>Route and fare</title>");
    expect(html, path).toMatch(
      new RegExp(`<link rel="canonical" href="https?://[^"/]+${path}" />`, "u"),
    );
    expect(html, path).toContain(`<div id="root" data-page="${path}">`);
    expect(html, path).toContain(`<span class="ticket__end-name">${from.name}</span>`);
    expect(html, path).toContain(`<span class="ticket__end-name">${to.name}</span>`);
  }
});

test("planning#306 a fare pair's page hydrates without a mismatch and keeps its painted ticket", async ({
  page,
}) => {
  await installMapsStub(page);
  await page.goto("/fare/uttara-north/motijheel");
  const painted = await page.locator(".ticket").elementHandle();
  await screenReady(page);
  await expect(page.getByRole("button", { name: "From: Uttara North" })).toBeVisible();
  await expect(page.getByRole("button", { name: "To: Motijheel" })).toBeVisible();
  // Hydration adopts the painted node; a render afresh would have replaced it. The URL stays the pair's page.
  expect(await page.evaluate((node) => node?.isConnected, painted)).toBe(true);
  expect(new URL(page.url()).pathname).toBe("/fare/uttara-north/motijheel");
});

test("planning#306 an old fare link with both ends becomes the pair's own page in place, with no new history entry", async ({
  page,
}) => {
  await installMapsStub(page);
  // A page before it, so Back has a known place to land: `history.length` is no baseline, because Firefox still counts
  // the tab's initial about:blank at document start and drops it later.
  await page.goto("/");
  await screenReady(page);
  await page.goto("/fare?from=uttara-north&to=motijheel");
  await screenReady(page);
  await expect(page.locator(".ticket")).toBeVisible();
  await expect
    .poll(() => new URL(page.url()).pathname + new URL(page.url()).search)
    .toBe("/fare/uttara-north/motijheel");
  // The old link's entry was replaced, not followed by a new one: Back leaves it for the page before.
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe("/");
});

test("planning#311 a Back or Forward to an old fare link of the pair already shown becomes the pair's page in place", async ({
  page,
}) => {
  await installMapsStub(page);
  const place = () => new URL(page.url()).pathname + new URL(page.url()).search;
  await page.goto("/fare/uttara-north/motijheel");
  await screenReady(page);
  await expect(page.locator(".ticket")).toBeVisible();
  // Two entries the app did not make: the same pair's old query link, as a session from before planning#306 holds it,
  // then the pair's page again. `pushState` fires no popstate, so the screen sees neither until Back.
  await page.evaluate(() => {
    window.history.pushState(null, "", "/fare?from=uttara-north&to=motijheel");
    window.history.pushState(null, "", "/fare/uttara-north/motijheel");
  });
  await page.goBack();
  await expect.poll(place).toBe("/fare/uttara-north/motijheel");
  await expect(page.getByRole("button", { name: "To: Motijheel" })).toBeVisible();
  // The old entry was replaced in place: Forward and Back again land on the pair's page, never on the query link.
  await page.goForward();
  await expect.poll(place).toBe("/fare/uttara-north/motijheel");
  await page.goBack();
  await expect.poll(place).toBe("/fare/uttara-north/motijheel");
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
