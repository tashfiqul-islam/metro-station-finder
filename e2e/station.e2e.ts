import type { Locator, Page } from "@playwright/test";

import { baselineDataset } from "../packages/core/src/stations/dataset.ts";
import {
  GOOGLE_HOSTS,
  axeBuilder,
  emulateMedia,
  expect,
  fontsLoaded,
  mediaMatches,
  mapReady,
  screenReady,
  test,
  triggerReady,
} from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/**
 * planning#194: Station detail in the real build with the enforced CSP and the Maps stub. The screen asks Google
 * nothing and calls no `/api`: stations and fares are bundled. Only a station id reaches the URL, and the route is no
 * tab of the section nav.
 */
const FARMGATE = "/station/farmgate";

async function open(page: Page, path = FARMGATE, heading = "Farmgate"): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: heading, exact: true })).toBeVisible();
  // The map layer is its own lazy chunk; its four tab stops must be there before any control count.
  await mapReady(page);
  await expect(
    page.getByRole("application", { name: "Schematic map of MRT Line 6", exact: true }),
  ).toBeVisible();
}

const position = (page: Page): Locator =>
  page.getByRole("group", { name: "Position on the line", exact: true });
const button = (page: Page, name: string): Locator =>
  page.getByRole("button", { name, exact: true });
const map = (page: Page): Locator =>
  page.getByRole("application", { name: "Schematic map of MRT Line 6", exact: true });
const path = (page: Page): string => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};

test("planning#194 AC1 AC4 a linked station: its stop, neighbours, coordinates and 15 fare rows; the title names the station (planning#300)", async ({
  page,
}) => {
  await open(page);
  await expect(page).toHaveTitle("Farmgate station · Metro Station Finder");
  await expect(page.getByText("Stop 11 of 16", { exact: true })).toBeVisible();
  await expect(position(page).getByRole("link")).toHaveText(["Bijoy Sarani", "Karwan Bazar"]);
  // The Directions link names this station (planning#371); the coordinate shown is its own, to five decimals.
  await expect(page.getByRole("link", { name: /^Directions in Google Maps/u })).toHaveAttribute(
    "href",
    /&destination=Farmgate\+Metro\+Rail\+Station&destination_place_id=ChIJMXAI4va5VTcRB5Z5EGPAczs&/u,
  );
  const farmgate = baselineDataset.stations.find(({ id }) => id === "farmgate");
  const { lat, lng } = farmgate?.coordinate ?? {};
  await expect(page.locator("dl.info dt")).toHaveText("Coordinates");
  await expect(page.locator("dl.info dd")).toHaveText(`${lat?.toFixed(5)}, ${lng?.toFixed(5)}`);
  const rows = page.locator(".fares__row");
  await expect(rows).toHaveCount(15);
  await expect(rows.first()).toHaveAttribute("href", "/fare/farmgate/uttara-north");
  // planning#361: each row also speaks its MRT or Rapid Pass fare, 10% off.
  await expect(rows.first()).toHaveAccessibleName(
    "Uttara North 70 taka With MRT or Rapid Pass 63 taka",
  );
  await expect(page.getByRole("list", { name: /^Stations on MRT Line 6/u })).toContainText(
    "Farmgate, highlighted",
  );
});

test("planning#194 AC2 at a terminus one neighbour shows and the end label points the other way", async ({
  page,
}) => {
  await open(page, "/station/motijheel", "Motijheel");
  await expect(position(page).getByRole("link")).toHaveText(["Bangladesh Secretariat"]);
  const label = page.locator(".nb__end");
  await expect(label).toHaveText("Uttara North");
  // The one arrow icon is the right arrow turned to point left, towards Uttara North.
  const transform = await label.locator("svg").evaluate((node) => getComputedStyle(node).transform);
  expect(transform).toBe("matrix(-1, 0, 0, 1, 0, 0)");
});

test("planning#194 AC3 Set as origin opens Route and fare with this station as From and the other end kept", async ({
  page,
}) => {
  await open(page, "/fare?from=pallabi&to=shahbagh", "Route and fare");
  await page.getByRole("link", { name: "Shahbag", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Shahbag", exact: true })).toBeFocused();
  await position(page).getByRole("link", { name: "Karwan Bazar" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Karwan Bazar" })).toBeFocused();
  await button(page, "Set as origin").click();
  await expect(button(page, "From: Karwan Bazar")).toBeVisible();
  await expect(button(page, "To: Shahbag")).toBeVisible();
  expect(path(page)).toBe("/fare/karwan-bazar/shahbagh");
});

test("planning#194 AC8 Back returns to the trip it came from; on a first load it goes to Nearby", async ({
  page,
}) => {
  await open(page, "/fare?from=mirpur-11&to=shahbagh", "Route and fare");
  await page.getByRole("link", { name: "Mirpur 11", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mirpur 11" })).toBeFocused();
  expect(path(page)).toBe("/station/mirpur-11");
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeFocused();
  expect(path(page)).toBe("/fare/mirpur-11/shahbagh");
  // A first load: Back is a link to Nearby, never a step out of the app.
  await fontsLoaded(page);
  await page.goto(FARMGATE);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: "Farmgate" })).toBeVisible();
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeFocused();
  expect(path(page)).toBe("/");
});

test("planning#194 Back after a deep link, a navigation and the browser Back stays in the app", async ({
  page,
}) => {
  await open(page);
  await button(page, "Set as origin").click();
  await expect(button(page, "From: Farmgate")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Farmgate" })).toBeFocused();
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeFocused();
  expect(path(page)).toBe("/");
});

test("planning#194 AC5 Show on map from a full sheet drops it to peek and focuses the map", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole("button", { name: /^Resize panel/u }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
  await button(page, "Show on map").click();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await expect(map(page)).toBeFocused();
});

test("planning#194 AC6 AC7 an unknown station shows the empty state at /station, and the route is no tab", async ({
  page,
}) => {
  await open(page, "/station?station=nowhere", "Station");
  expect(path(page)).toBe("/station");
  await expect(page.getByText("Choose a station on the line")).toBeVisible();
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs).toHaveText(["Nearby", "Fare", "Line", "Settings"]);
  await expect(page.locator('nav [aria-current="page"]')).toHaveCount(0);
  await page.getByRole("link", { name: "Go to Nearby" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeFocused();
});

test("planning#194 the screen asks no Google host and no /api, and the URL holds only a station id", async ({
  page,
}) => {
  const google: string[] = [];
  page.on("request", (request) => {
    if (GOOGLE_HOSTS.test(request.url())) google.push(request.url());
  });
  await installMapsStub(page);
  await page.goto("/fare?from=uttara-north&to=motijheel");
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  const api = trackApiRequests(page);
  const before = google.length;
  await page.getByRole("link", { name: "Motijheel", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Motijheel" })).toBeFocused();
  await position(page).getByRole("link", { name: "Bangladesh Secretariat" }).click();
  await button(page, "Show on map").click();
  await page.locator(".fares__row").first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeFocused();
  expect(google.slice(before)).toEqual([]);
  // The shell's web-vitals beacon (ADR-0019) may go to /api/vitals at any moment; it is not this screen's.
  const paths = api.map(({ url }) => new URL(url).pathname);
  expect(paths.filter((each) => each !== "/api/vitals")).toEqual([]);
  await expectNoCoordinateInApi(page, api);
  expect(path(page)).toBe("/fare/bangladesh-secretariat/uttara-north");
});

// planning#324: `/station/nowhere` answers 404 with the app's page; the fixture allows the browser's line for that load.
test.describe("an unknown station's page, answered with a 404 (planning#324)", () => {
  test("planning#305 an old link, /station?station=<id>, becomes the station's own page in place; an unknown station's page shows the empty state", async ({
    page,
  }) => {
    await open(page, "/line", "Line 6");
    const entries = await page.evaluate(() => window.history.length);
    await fontsLoaded(page);
    await page.goto("/station?station=farmgate");
    await screenReady(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Farmgate", exact: true }),
    ).toBeVisible();
    await expect(page).toHaveTitle("Farmgate station · Metro Station Finder");
    await expect.poll(() => path(page)).toBe("/station/farmgate");
    // In place: the load is the one new entry.
    expect(await page.evaluate(() => window.history.length)).toBe(entries + 1);
    await fontsLoaded(page);
    expect((await page.goto("/station/nowhere"))?.status()).toBe(404);
    await screenReady(page);
    await expect(
      page.getByRole("heading", { level: 1, name: "Station", exact: true }),
    ).toBeVisible();
    await expect.poll(() => path(page)).toBe("/station");
    await expect(page.getByText("Choose a station on the line")).toBeVisible();
    // planning#335: the page says why, as Route and fare does for an unknown end.
    await expect(page.getByText("The link’s station isn’t on Line 6.")).toBeVisible();
  });
});

/**
 * The shell's own tab stops: the Home link and the nav's tab links (read from the DOM) where links are tabbable,
 * the theme button, the three sheet-handle controls below 768 px, and after the panel the map and its three buttons.
 */
async function shellStops(page: Page): Promise<number> {
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  // planning#195: the palette trigger, a lazy chunk, is one more stop in the controls cluster.
  await triggerReady(page);
  await expect(page.getByRole("button", { name: "Search stations and actions" })).toBeVisible();
  // The skip link (planning#348 m10) and the Home link, then the tabs, where this browser Tabs to links.
  const links = (await linksAreTabbable(page)) ? 2 + (await tabs.count()) : 0;
  const narrow = (await page.evaluate(() => window.innerWidth)) < 768;
  return links + 2 + (narrow ? 3 : 0) + 4;
}

for (const width of [390, 1280]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`planning#194 AC9 keyboard order and axe at ${width} px, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await emulateMedia(page, { colorScheme: scheme });
      await open(page);
      expect(await mediaMatches(page, `(prefers-color-scheme: ${scheme})`)).toBe(true);
      const links = await linksAreTabbable(page);
      // Back, 2 neighbours, Directions and 15 fare rows are links; Set as origin, Set as destination and Show on
      // map are buttons.
      await expectTabReachesEveryControl(page, {
        expected: (await shellStops(page)) + 3 + (links ? 19 : 0),
      });
      if (links) {
        // Handoff order: Back, neighbour stops (2), Set as origin, Set as destination, Show on map, Directions,
        // fares (15).
        await page.getByRole("link", { name: "Back", exact: true }).focus();
        const order = [];
        for (let step = 0; step < 22; step += 1) {
          order.push(await page.evaluate(() => document.activeElement?.textContent?.trim() ?? ""));
          await page.keyboard.press("Tab");
        }
        expect(order.slice(0, 7)).toEqual([
          "Back",
          "Bijoy Sarani",
          "Karwan Bazar",
          "Set as origin",
          "Set as destination",
          "Show on map",
          "Directions in Google Maps (opens in a new tab)",
        ]);
        expect(order[7]).toMatch(/^Uttara North/u);
        expect(order[21]).toMatch(/^Motijheel/u);
      }
      expect((await axeBuilder(page).analyze()).violations).toEqual([]);
    });
  }
}

test("planning#194 AC9 reduced motion stops the current stop's pop; forced colours and the empty state pass axe", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce", forcedColors: "active" });
  await open(page);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  const animation = await page
    .locator(".nb__stop--current .nb__dot")
    .evaluate((node) => getComputedStyle(node).animationName);
  expect(animation).toBe("none");
  expect((await axeBuilder(page).analyze()).violations).toEqual([]);
  await fontsLoaded(page);
  await page.goto("/station");
  await screenReady(page);
  await expect(page.getByText("Choose a station on the line")).toBeVisible();
  expect((await axeBuilder(page).analyze()).violations).toEqual([]);
});

test("planning#194 AC9 without reduced motion the current stop pops in", async ({ page }) => {
  await open(page);
  const animation = await page
    .locator(".nb__stop--current .nb__dot")
    .evaluate((node) => getComputedStyle(node).animationName);
  expect(animation).toBe("mark-pop");
});
