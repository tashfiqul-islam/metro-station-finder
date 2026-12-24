import type { Page } from "@playwright/test";

import { expect, mapReady, screenReady, test } from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable, shellStops } from "./keyboard";
import { installMapsStub, placeSearch, searchForPlace, stubGeolocation } from "./maps-stub";
import type { StubOptions } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest, readStyling, stylesheetProblems } from "./stylesheets";

async function openSlice(page: Page, options: StubOptions = {}) {
  const stub = await installMapsStub(page, options);
  await page.goto("/");
  await screenReady(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  return stub;
}

/**
 * The shell's own tab stops, the map and its three buttons included. Nearby on a phone has no header controls and no
 * sheet at rest, so there only the skip link and the tabs come first.
 */
async function nearbyShellStops(page: Page): Promise<number> {
  if ((await page.evaluate(() => window.innerWidth)) >= 768) return shellStops(page);
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  return 4 + ((await linksAreTabbable(page)) ? 1 + (await tabs.count()) : 0);
}

/** The directions sheet's summary of the walk. */
const ROUTE_TEXT = "15 min walk, about 1.2 km";
const summary = (page: Page) => page.locator(".dir-summary output");

const station = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

test("A searched place shows its nearest station, the walking route and the fare range", async ({
  page,
}) => {
  const stub = await openSlice(page);
  await expect(placeSearch(page)).toBeVisible();
  await searchForPlace(page, "motijheel");

  await expect(station(page, "Motijheel")).toBeFocused();
  await expect(page.locator(".dir-station .metric__about")).toContainText("Nearest");
  await expect(summary(page)).toContainText(ROUTE_TEXT);
  const fare = page.locator(".result__fare");
  await expect(fare).toContainText("Single fare from this station");
  await expect(fare).toContainText("20 taka");
  await expect(fare).toContainText("100 taka");
  await expect(
    page.getByText(
      "Fares as of: DTCA notice dated 8 September 2022; last checked 5 November 2026.",
    ),
  ).toBeVisible();

  const calls = await stub.calls();
  // One location fetch and one walking route.
  expect(calls.fetchFields).toEqual([["location"]]);
  expect(calls.routes).toEqual([
    expect.objectContaining({
      travelMode: "WALKING",
      fields: ["distanceMeters", "durationMillis", "path"],
    }),
  ]);
  expect(calls.scriptUrls).toHaveLength(1);
  expect(calls.scriptUrls[0]).toContain("v=3.66");
  // Labels and place suggestions follow Bangladesh; no language is set.
  expect(calls.scriptUrls[0]).toContain("region=BD");
  expect(calls.scriptUrls[0]).not.toContain("language=");
  expect(stub.blocked).toEqual([]);
  // Nothing inline, and only the linked stylesheets this screen needs.
  const styling = await readStyling(page);
  expect(stylesheetProblems(styling, builtManifest(), [NEARBY_SCREEN])).toEqual([]);
  expect(styling.styleElements).toBe(0);
  expect(styling.styleAttributes).toBe(0);
});

test("When the walking route fails, fixed copy shows and the station and fare stay", async ({
  page,
}) => {
  await openSlice(page, { routeFails: true });
  await searchForPlace(page, "motijheel");
  await expect(page.getByRole("alert")).toHaveText(
    "The walking route is unavailable. The station and fare are still correct.",
  );
  await expect(page.locator("body")).not.toContainText("secret");
  await expect(station(page, "Motijheel")).toBeVisible();
  // With no route distance, how far the station is in a straight line.
  await expect(page.getByText(/in a straight line\.$/u)).toBeVisible();
  await expect(page.locator(".result__fare")).toContainText("Single fare from this station");
});

test.describe("when the Maps script cannot load", () => {
  test.use({ allowedConsoleError: /Failed to load resource|ERR_FAILED/u });

  test("With no Maps script a good fix keeps its station and fare, and the route and place search say they failed", async ({
    page,
  }) => {
    await stubGeolocation(page, { lat: 23.87, lng: 90.367 });
    await openSlice(page, { scriptFails: true });
    await expect(placeSearch(page)).toBeVisible();
    await page.locator("button.ns-locate").click();
    await expect(station(page, "Uttara North")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveText(
      "The walking route is unavailable. The station and fare are still correct.",
    );
    await expect(page.locator(".result__fare")).toContainText("Single fare from this station");
    // The same failure makes place search unavailable; the field stays for station names.
    await page.getByRole("button", { name: /change the start/u }).click();
    await expect(
      page.getByText("Place search is unavailable right now. Station names still work."),
    ).toBeVisible();
    await expect(placeSearch(page)).toBeVisible();
  });
});

test("The keyboard reaches every control with a visible focus indicator", async ({ page }) => {
  await openSlice(page);
  // The map layer is a lazy chunk that can arrive after the screen.
  await mapReady(page);
  await expect(
    page.getByRole("application", { name: "Schematic map of MRT Line 6", exact: true }),
  ).toBeVisible();
  // The search field, Use my location and the privacy Details.
  const shell = await nearbyShellStops(page);
  await expectTabReachesEveryControl(page, { expected: shell + 3 });
  await searchForPlace(page, "motijheel");
  await expect(summary(page)).toContainText(ROUTE_TEXT);
  // The directions card has six controls in place of the search; the sheet adds two other stations, and Open in
  // Google Maps where this browser Tabs to links.
  const link = (await linksAreTabbable(page)) ? 1 : 0;
  // On a phone the sheet appears with the result, with its grip and two snap buttons.
  const handle = (await page.evaluate(() => window.innerWidth)) < 768 ? 3 : 0;
  await expectTabReachesEveryControl(page, { expected: shell + 6 + link + 2 + handle });
});

test("Assistive technology reads the idle Nearby page in order", async ({ page }) => {
  await openSlice(page);
  await expect(page.getByRole("main")).toMatchAriaSnapshot(`
      - main:
        - heading "Nearest Metro station" [level=1]
        - region "Choose a place":
          - heading "Choose a place" [level=2]
          - combobox "Search a place or station"
          - status
          - button "Use my location"
          - paragraph: Your position and searches go only to Google.
          - group:
            - text: Details
        - status
    `);
});
