import type { Page } from "@playwright/test";

import { expect, mapReady, screenReady, test, triggerReady } from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";
import {
  expectNoCoordinateInApi,
  installMapsStub,
  placeSearch,
  searchForPlace,
  stubGeolocation,
  trackApiRequests,
} from "./maps-stub";
import type { StubOptions } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest, readStyling, stylesheetProblems } from "./stylesheets";

/** The slice runs at / against the real build, the real `_headers` and a fake Maps API. */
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
 * Controls the layout shell adds before the slice: the Home link and the section nav's tab links, read from the DOM
 * so a new tab needs no edit here (links count where this browser Tabs to them), the palette trigger and the theme
 * button, and the sheet handle's three below 768 px.
 */
async function shellControls(page: Page): Promise<number> {
  const width = await page.evaluate(() => window.innerWidth);
  // The nav is a deferred shell chunk: wait for it before counting its links.
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  // planning#195: the palette trigger is a lazy chunk too.
  await triggerReady(page);
  await expect(page.getByRole("button", { name: "Search stations and actions" })).toBeVisible();
  // The skip link (planning#348 m10) and the Home link, then the tabs, where this browser Tabs to links.
  const links = (await linksAreTabbable(page)) ? 2 + (await tabs.count()) : 0;
  return links + (width < 768 ? 5 : 2);
}

// METRO-163: the one search field; the places behind it are covered in place-search.e2e.ts.
const searchFor = searchForPlace;
const ROUTE_TEXT = "about 1.2 km, 15 min · est.";

const station = (page: Page, name: string) => page.getByRole("heading", { level: 2, name });

test.describe("nearest station from a searched place (METRO-88)", () => {
  test("METRO-88 A1 A2 A3 a searched place shows the station, the estimate, the walking route and the fare range", async ({
    page,
  }) => {
    const stub = await openSlice(page);
    await expect(placeSearch(page)).toBeVisible();
    await searchFor(page, "motijheel");

    await expect(station(page, "Motijheel")).toBeFocused();
    await expect(page.getByText("straight-line distance · est.")).toBeVisible();
    await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
    // METRO-113: the destination picker is gone; the result shows the fare range and its footnote.
    const fare = page.locator(".result__fare");
    await expect(fare).toContainText("Single fare from here");
    await expect(fare).toContainText("20 taka");
    await expect(fare).toContainText("100 taka");
    await expect(
      page.getByText(
        "Fares as of: DTCA notice dated 8 September 2022; last checked 5 November 2026.",
      ),
    ).toBeVisible();

    const calls = await stub.calls();
    // One Essentials-only fetch and one walking route for the selection; nothing reached Google.
    expect(calls.fetchFields).toEqual([["location"]]);
    expect(calls.routes).toEqual([
      expect.objectContaining({
        travelMode: "WALKING",
        fields: ["distanceMeters", "durationMillis", "path"],
      }),
    ]);
    expect(calls.scriptUrls).toHaveLength(1);
    expect(calls.scriptUrls[0]).toContain("v=3.66");
    // planning#358: labels and Places biasing follow Bangladesh; no language is set.
    expect(calls.scriptUrls[0]).toContain("region=BD");
    expect(calls.scriptUrls[0]).not.toContain("language=");
    expect(stub.blocked).toEqual([]);
  });

  test("METRO-88 A5 the slice applies no inline style and only same-origin linked stylesheets", async ({
    page,
  }) => {
    await openSlice(page);
    await searchFor(page, "motijheel");
    await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
    // Rules, not counts (planning#207): first-party linked files under /assets/, none twice, the HTML links exactly the
    // entry's CSS and only Nearby's screen CSS is loaded, allowed by `style-src 'self'`; nothing inline (METRO-58,
    // METRO-105).
    const styling = await readStyling(page);
    expect(stylesheetProblems(styling, builtManifest(), [NEARBY_SCREEN])).toEqual([]);
    expect({
      styleElements: styling.styleElements,
      styleAttributes: styling.styleAttributes,
    }).toEqual({
      styleElements: 0,
      styleAttributes: 0,
    });
  });

  test("METRO-88 A9 no /api request carries a coordinate", async ({ page }) => {
    const stub = await openSlice(page);
    const apiRequests = trackApiRequests(page);
    await searchFor(page, "uttara");
    await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
    await expectNoCoordinateInApi(page, apiRequests);
    expect(stub.blocked).toEqual([]);
  });

  test("METRO-88 A7 denied location shows fixed copy and place search still works", async ({
    page,
  }) => {
    await stubGeolocation(page, "denied");
    await openSlice(page);
    await page.locator("button.locate").click();
    // METRO-113: focus moves to the notice's first action, so the notice is a labelled group, not also an alert.
    const notice = page.getByRole("group", {
      name: "Location is turned off. Search for a place instead.",
    });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("button", { name: "Search for a place" })).toBeFocused();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await searchFor(page, "uttara");
    await expect(station(page, "Uttara North")).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(notice).toHaveCount(0);
  });

  test("METRO-114 the device position finds the station and asks Google for one walking route, never our /api", async ({
    page,
  }) => {
    await stubGeolocation(page, { lat: 23.87, lng: 90.367 });
    const stub = await openSlice(page);
    const apiRequests = trackApiRequests(page);
    await page.locator("button.locate").click();
    await expect(station(page, "Uttara North")).toBeFocused();
    await expect(page.getByText("straight-line distance · est.")).toBeVisible();
    // A good fix asks for exactly one route, shown as an estimate; no place search was needed.
    await stub.routed();
    await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
    await expect(page.getByText("The walking route is unavailable.", { exact: false })).toHaveCount(
      0,
    );
    await expectNoCoordinateInApi(page, apiRequests);
    const calls = await stub.calls();
    expect(calls.fetchFields).toEqual([]);
    expect(calls.routes).toHaveLength(1);
    expect(calls.scriptUrls).toHaveLength(1);
  });

  test.describe("a rough device location (METRO-103)", () => {
    test("METRO-103 a coarse fix shows fixed copy, no station and no walking-route request", async ({
      page,
    }) => {
      await stubGeolocation(page, { lat: 23.87, lng: 90.367, accuracy: 25_000 });
      const stub = await openSlice(page);
      const apiRequests = trackApiRequests(page);
      await page.locator("button.locate").click();
      const notice = page.getByRole("group", { name: /found your position only roughly/u });
      await expect(notice).toHaveText(
        /Your device found your position only roughly, with an error of about 25 km\. The nearest station could be wrong, so none is shown\. Search for a place instead\./u,
      );
      await expect(notice.getByRole("button", { name: "Try again" })).toBeFocused();
      await expect(page.locator(".result")).toHaveCount(0);
      await expect(page.getByText("straight-line distance · est.")).toHaveCount(0);
      await expectNoCoordinateInApi(page, apiRequests);
      // A rough fix asks for no route; the one script is the one the app opened with (planning#353).
      expect((await stub.calls()).routes).toEqual([]);
      await stub.loaded();
      expect((await stub.calls()).scriptUrls).toHaveLength(1);
      // The place search keeps working and replaces the warning with a result.
      await searchFor(page, "motijheel");
      await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(notice).toHaveCount(0);
    });

    test("METRO-103 a precise fix of about 20 m gives the station and, since METRO-114, one route", async ({
      page,
    }) => {
      await stubGeolocation(page, { lat: 23.87, lng: 90.367, accuracy: 20 });
      const stub = await openSlice(page);
      await page.locator("button.locate").click();
      await expect(station(page, "Uttara North")).toBeVisible();
      await expect(page.getByRole("alert")).toHaveCount(0);
      await stub.routed();
      await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
      expect((await stub.calls()).routes).toHaveLength(1);
    });
  });

  test.describe("when the place fetch fails", () => {
    test("METRO-88 A8 fixed copy shows and the location path still gives station and fare", async ({
      page,
    }) => {
      await stubGeolocation(page, { lat: 23.728, lng: 90.419 });
      await openSlice(page, { fetchFails: true });
      await searchFor(page, "motijheel");
      // The field stays (a failed selection is not an unavailable library); the fixed copy is an alert.
      const alert = page.getByRole("alert");
      await expect(alert).toHaveText(
        "Place search is unavailable right now. Station names still work.",
      );
      await expect(page.locator("body")).not.toContainText("secret");
      await page.locator("button.locate").click();
      await expect(station(page, "Motijheel")).toBeVisible();
      await expect(page.locator(".result__fare")).toContainText("Single fare from here");
    });
  });

  test.describe("when the walking route fails", () => {
    test("METRO-88 A8 fixed copy shows for the route while the station and fare stay", async ({
      page,
    }) => {
      await openSlice(page, { routeFails: true });
      await searchFor(page, "motijheel");
      await expect(page.getByRole("alert")).toHaveText(
        "The walking route is unavailable. The station and fare are still correct.",
      );
      await expect(page.locator("body")).not.toContainText("secret");
      await expect(station(page, "Motijheel")).toBeVisible();
      await expect(page.locator(".result__fare")).toContainText("Single fare from here");
    });
  });

  test.describe("when the Maps script cannot load", () => {
    test.use({ allowedConsoleError: /Failed to load resource|ERR_FAILED/u });

    test("METRO-114 a good fix keeps its station and fare, the route fails visibly, and place search shows its notice while the field stays", async ({
      page,
    }) => {
      await stubGeolocation(page, { lat: 23.87, lng: 90.367 });
      await openSlice(page, { scriptFails: true });
      // Nothing was asked of Google yet, so no notice shows yet; the field is there.
      await expect(placeSearch(page)).toBeVisible();
      await page.locator("button.locate").click();
      await expect(station(page, "Uttara North")).toBeVisible();
      // The route needed the script, the script failed: the result stays with the fixed copy.
      await expect(page.getByRole("alert")).toHaveText(
        "The walking route is unavailable. The station and fare are still correct.",
      );
      await expect(page.locator(".result__fare")).toContainText("Single fare from here");
      // The same failure makes place search unavailable: the notice shows under the field, which stays for
      // station names (METRO-163).
      await expect(
        page.getByText("Place search is unavailable right now. Station names still work."),
      ).toBeVisible();
      await expect(placeSearch(page)).toBeVisible();
    });
  });

  test("METRO-88 A6 the keyboard reaches every control with a visible focus indicator", async ({
    page,
  }) => {
    await openSlice(page);
    // The map layer is its own lazy chunk and can arrive after the screen (planning#244): walk once its stop is there.
    await mapReady(page);
    await expect(
      page.getByRole("application", { name: "Schematic map of MRT Line 6", exact: true }),
    ).toBeVisible();
    // The search field and the location button, after the shell's controls: the Home link, the theme button, plus
    // the three sheet-handle controls where the sheet is drawn. The field's own locate button is no Tab stop
    // (planning#301): it is the pointer twin of the location button that follows it.
    // The line map adds four tab stops (METRO-111): the map and its three zoom buttons, after the panel's content.
    const shell = (await shellControls(page)) + 4;
    // planning#356: the consent line's Terms and privacy link, where this browser Tabs to links.
    const link = (await linksAreTabbable(page)) ? 1 : 0;
    await expectTabReachesEveryControl(page, { expected: shell + 2 + link });
    await searchFor(page, "motijheel");
    await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
    // METRO-113: the result adds its Directions link (counted where this browser Tabs to links). METRO-163: the
    // field now holds the chosen place's name, so its Clear button is a control too.
    await expectTabReachesEveryControl(page, { expected: shell + 2 + link + 1 + link });
  });

  test("METRO-88 idle page: accessibility tree of main", async ({ page }) => {
    await openSlice(page);
    // METRO-163: one field for stations and places comes first, then the primary action and the consent line. The
    // field's locate button is a pointer twin hidden from assistive technology (planning#304), so the tree has one.
    await expect(page.getByRole("main")).toMatchAriaSnapshot(`
      - main:
        - heading "Nearest Metro station" [level=1]
        - paragraph: Find the nearest Dhaka MRT Line 6 station, the walk to it and the fare.
        - region "Where are you?":
          - heading "Where are you?" [level=2]
          - combobox "Search a place or station"
          - status
          - button "Use my location"
          - status
          - paragraph:
            - text: /Your position and the place you choose are not sent to our server.*/
            - link "Terms and privacy":
              - /url: /terms
    `);
  });
});
