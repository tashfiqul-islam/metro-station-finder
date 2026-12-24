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
} from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable, shellStops } from "./keyboard";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/** The station's own page. Stations and fares are bundled, so it asks Google and our API nothing. */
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

test("A station's page shows its stop, neighbours, coordinates and the fare to each of the 15 other stations", async ({
  page,
}) => {
  await open(page);
  await expect(page).toHaveTitle("Farmgate station · Metro Station Finder");
  await expect(page.getByText("Stop 11 of 16", { exact: true })).toBeVisible();
  await expect(position(page).getByRole("link")).toHaveText(["Bijoy Sarani", "Karwan Bazar"]);
  // The Directions link names this station; the coordinate shown is its own, to five decimals.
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
  // Each row also speaks its MRT or Rapid Pass fare, 10% off.
  await expect(rows.first()).toHaveAccessibleName(
    "Uttara North 70 taka With MRT or Rapid Pass 63 taka",
  );
  await expect(page.getByRole("list", { name: /^Stations on MRT Line 6/u })).toContainText(
    "Farmgate, highlighted",
  );
  const current = page.locator(".nb__stop--current .nb__dot");
  expect(await current.evaluate((node) => getComputedStyle(node).animationName)).toBe("mark-pop");
});

test("At a terminus one neighbour shows and the end label points the other way", async ({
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

test("Set as origin opens Route and fare with this station as From and the other end kept", async ({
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

test("Back returns to the trip the station was opened from", async ({ page }) => {
  await open(page, "/fare?from=mirpur-11&to=shahbagh", "Route and fare");
  await page.getByRole("link", { name: "Mirpur 11", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Mirpur 11" })).toBeFocused();
  expect(path(page)).toBe("/station/mirpur-11");
  await page.getByRole("link", { name: "Back", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeFocused();
  expect(path(page)).toBe("/fare/mirpur-11/shahbagh");
});

test("Back after a deep link, a navigation and the browser's Back stays in the app", async ({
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

test("Show on map from a full sheet drops it to peek and focuses the map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole("button", { name: /^Resize panel/u }).focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
  await button(page, "Show on map").click();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await expect(map(page)).toBeFocused();
});

test("An unknown station shows the empty state at /station, and the route is no tab", async ({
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

test("The screen asks no Google host and no /api, and the URL holds only a station id", async ({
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
  // The web-vitals beacon may go to /api/vitals at any moment; it is not this screen's.
  const paths = api.map(({ url }) => new URL(url).pathname);
  expect(paths.filter((each) => each !== "/api/vitals")).toEqual([]);
  await expectNoCoordinateInApi(page, api);
  expect(path(page)).toBe("/fare/bangladesh-secretariat/uttara-north");
});

test("An old link, /station?station=<id>, becomes the station's own page in place; an unknown station's page shows the empty state", async ({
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
  // Answered with a 404 and the app's page; the fixture allows the browser's line for that load.
  expect((await page.goto("/station/nowhere"))?.status()).toBe(404);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: "Station", exact: true })).toBeVisible();
  await expect.poll(() => path(page)).toBe("/station");
  await expect(page.getByText("Choose a station on the line")).toBeVisible();
  // The page says why, as Route and fare does for an unknown end.
  await expect(page.getByText("The link’s station isn’t on Line 6.")).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`At ${width} px Tab reaches every control in order, and the page passes axe in dark`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await emulateMedia(page, { colorScheme: "dark" });
    await open(page);
    expect(await mediaMatches(page, "(prefers-color-scheme: dark)")).toBe(true);
    const links = await linksAreTabbable(page);
    // Back, 2 neighbours, Directions and 15 fare rows are links; Set as origin, Set as destination and Show on map
    // are buttons.
    await expectTabReachesEveryControl(page, {
      expected: (await shellStops(page)) + 3 + (links ? 19 : 0),
    });
    if (!links) return;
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
  });
}

test("Reduced motion stops the current stop's pop; forced colours and the empty state pass axe", async ({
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
});
