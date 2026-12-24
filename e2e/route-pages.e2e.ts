import { baselineDataset } from "../packages/core/src/stations/dataset.ts";
import { ROUTE_SCREENS } from "../scripts/build/route-table-preload";
import { htmlPreloads } from "../scripts/gates/bundle-budget";
import { expect, fontsLoaded, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { builtManifest } from "./stylesheets";

/** Every route of the app, with its title and the h1 its prerendered page paints. */
const ROUTES = [
  { path: "/", title: "Nearest Metro station · Metro Station Finder", h1: "Nearest Metro station" },
  { path: "/fare", title: "Route and fare · Metro Station Finder", h1: "Route and fare" },
  { path: "/line", title: "Line 6 · Metro Station Finder", h1: "Line 6" },
  { path: "/settings", title: "Settings · Metro Station Finder", h1: "Settings" },
  { path: "/station", title: "Station · Metro Station Finder", h1: "Station" },
  {
    path: "/terms",
    title: "Terms and privacy · Metro Station Finder",
    h1: "Terms and privacy",
  },
] as const;

/** The content of one meta tag of a served page, written across lines or not. */
const metaContent = (html: string, attribute: string): string | undefined =>
  new RegExp(`<meta\\s+(?:name|property)="${attribute}"\\s+content="([^"]*)"`, "u").exec(html)?.[1];

test("The route list here is the build's: every route with a screen module has a case", () => {
  expect(ROUTES.map(({ path }) => path)).toEqual(Object.keys(ROUTE_SCREENS));
});

for (const { path, title, h1 } of ROUTES)
  test(`${path} is served prerendered with its own title and URL, preloads no other screen and hydrates`, async ({
    page,
  }) => {
    const response = await page.request.get(path);
    expect(response.status()).toBe(200);
    const html = await response.text();
    // An unresolved Vite placeholder would be requested as a URL.
    expect(html).not.toContain("__VITE_ASSET__");
    expect(html).toContain(`<title>${title}</title>`);
    // The page's own description in all three tags, and its title as og:title.
    const description = metaContent(html, "description");
    expect(description).toBeTruthy();
    expect(metaContent(html, "og:description")).toBe(description);
    expect(metaContent(html, "twitter:description")).toBe(description);
    expect(metaContent(html, "og:title")).toBe(title);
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

test("Every station has its own prerendered page with its name, title and URL", async ({
  page,
}) => {
  for (const { id, name } of baselineDataset.stations) {
    const path = `/station/${id}`;
    const response = await page.request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html, path).toContain(`<title>${name} station · Metro Station Finder</title>`);
    expect(metaContent(html, "description"), path).toContain(`${name} station`);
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

test("Fare pair pages are served prerendered with their ticket and URL: each station once as From and once as To", async ({
  page,
}) => {
  // The built-files check in `station-picker.e2e.ts` reads all 240. Served, 16 here: each station to the next along the
  // line and the last back to the first.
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
    expect(html, path).toContain(
      `<title>${from.name} to ${to.name} fare · Metro Station Finder</title>`,
    );
    expect(metaContent(html, "og:description"), path).toContain(`from ${from.name} to ${to.name}`);
    expect(html, path).toMatch(
      new RegExp(`<link rel="canonical" href="https?://[^"/]+${path}" />`, "u"),
    );
    expect(html, path).toContain(`<div id="root" data-page="${path}">`);
    expect(html, path).toContain(`<span class="ticket__end-name">${from.name}</span>`);
    expect(html, path).toContain(`<span class="ticket__end-name">${to.name}</span>`);
  }
});

test("A fare pair's page and a station's page hydrate without a mismatch and keep what they painted", async ({
  page,
}) => {
  await installMapsStub(page);
  for (const [path, part, title] of [
    ["/station/farmgate", "main h1", "Farmgate station · Metro Station Finder"],
    [
      "/fare/uttara-north/motijheel",
      ".ticket",
      "Uttara North to Motijheel fare · Metro Station Finder",
    ],
  ] as const) {
    await page.goto(path);
    const painted = await page.locator(part).elementHandle();
    await screenReady(page);
    await expect(page).toHaveTitle(title);
    // Hydration adopts the painted node; a render afresh would have replaced it.
    expect(await page.evaluate((node) => node?.isConnected, painted), path).toBe(true);
    expect(new URL(page.url()).pathname).toBe(path);
    await fontsLoaded(page);
  }
  await expect(page.getByRole("button", { name: "From: Uttara North" })).toBeVisible();
  await expect(page.getByRole("button", { name: "To: Motijheel" })).toBeVisible();
});

test("An old fare link with both ends becomes the pair's own page in place, with no new history entry", async ({
  page,
}) => {
  await installMapsStub(page);
  // A page before it, so Back has a known place to land: Firefox's `history.length` is no baseline. Leaving a page
  // while its lazy chunks load cancels them, which WebKit reports as a render error, so wait for them.
  await page.goto("/");
  await screenReady(page);
  await page.waitForLoadState("networkidle");
  await page.goto("/fare?from=uttara-north&to=motijheel");
  await screenReady(page);
  await expect(page.locator(".ticket")).toBeVisible();
  await expect
    .poll(() => new URL(page.url()).pathname + new URL(page.url()).search)
    .toBe("/fare/uttara-north/motijheel");
  await page.waitForLoadState("networkidle");
  // The old link's entry was replaced, not followed by a new one: Back leaves it for the page before.
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname + new URL(page.url()).search).toBe("/");
});

test("Back or Forward to an old fare link of the pair already shown becomes the pair's page in place", async ({
  page,
}) => {
  await installMapsStub(page);
  const place = () => new URL(page.url()).pathname + new URL(page.url()).search;
  await page.goto("/fare/uttara-north/motijheel");
  await screenReady(page);
  await expect(page.locator(".ticket")).toBeVisible();
  // Two entries the app did not make: the same pair's old query link, as an earlier session holds it, then the pair's
  // page again. `pushState` fires no popstate, so the screen sees neither until Back.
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

test("The sitemap lists every page at the site's origin, and robots.txt points at it", async ({
  page,
}) => {
  const response = await page.request.get("/sitemap.xml");
  expect(response.status()).toBe(200);
  const xml = await response.text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/gu)].map(
    (match) => new URL(match[1] ?? "").pathname,
  );
  const { stations } = baselineDataset;
  expect(locs).toHaveLength(
    ROUTES.length + stations.length + stations.length * (stations.length - 1),
  );
  for (const path of [
    ...ROUTES.map((route) => route.path),
    "/fare/uttara-north/motijheel",
    "/station/farmgate",
  ])
    expect(locs).toContain(path);
  const robots = await (await page.request.get("/robots.txt")).text();
  expect(robots).toMatch(/^Sitemap: https:\/\/[^/]+\/sitemap\.xml$/mu);
});

test("Another spelling of a page redirects to it for good, and the page itself never redirects", async ({
  page,
}) => {
  for (const [path, target] of [
    ["/station/Farmgate", "/station/farmgate"],
    ["/station/shahbag", "/station/shahbagh"],
    ["/station/bijoy-sarani", "/station/bijoy-sharani"],
    ["/fare/farmgate/farmgate", "/fare?from=farmgate&to=farmgate"],
  ] as const) {
    const response = await page.request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(301);
    expect(response.headers()["location"], path).toBe(target);
  }
  const own = await page.request.get("/station/farmgate", { maxRedirects: 0 });
  expect(own.status()).toBe(200);
});
