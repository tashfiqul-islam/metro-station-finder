import type { Page } from "@playwright/test";

import { expect, screenReady, test } from "./fixtures";
import {
  expectNoCoordinateInApi,
  installMapsStub,
  placeSearch,
  searchForPlace,
  stubGeolocation,
  trackApiRequests,
} from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/**
 * planning#336: a device position or a chosen place outside the Dhaka area gets the out-of-area notice instead of a
 * nearest station, and no walking route is asked for. Synthetic points only: the open Atlantic stands for "far
 * outside Dhaka"; no real position and no real Google call.
 */
const OUTSIDE =
  "That location is outside Dhaka. Stations are found only for places in Dhaka city. Search for a place instead.";
/** planning#348 c1: after a place search the notice does not tell the user to search for a place instead. */
const OUTSIDE_PLACE =
  "That place is outside Dhaka. Stations are found only for places in Dhaka city. Try a place in Dhaka.";

async function open(page: Page): Promise<MapsStub> {
  const stub = await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await expect(page.locator("button.ns-locate")).toBeVisible();
  return stub;
}

/** Lets finite animations (the notice rises in) end before the fixture's axe scan measures colours. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  );
}

test.describe("out of the Dhaka area (planning#336)", () => {
  test.afterEach(async ({ page }) => {
    await settle(page);
  });

  test("planning#336 a device position far outside Dhaka shows the notice, no station and no walking route", async ({
    page,
  }) => {
    await stubGeolocation(page, { lat: 0, lng: -30, accuracy: 20 });
    const stub = await open(page);
    const apiRequests = trackApiRequests(page);
    await page.locator("button.ns-locate").click();

    const notice = page.getByRole("group", { name: OUTSIDE });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("button", { name: "Search for a place" })).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
    await expect(page.getByText("straight-line distance · est.")).toHaveCount(0);
    await expect(page.getByText(/km/u)).toHaveCount(0);
    await expectNoCoordinateInApi(page, apiRequests);
    const calls = await stub.calls();
    expect(calls.routes).toEqual([]);

    // The station picker stays usable: the notice's action moves focus to the one field, and a station name works.
    await notice.getByRole("button", { name: "Search for a place" }).click();
    await expect(placeSearch(page)).toBeFocused();
    await placeSearch(page).fill("Motijheel");
    const option = page.getByRole("option", { name: /Motijheel/u }).first();
    await expect(option).toBeVisible();
    await placeSearch(page).press("ArrowDown");
    await placeSearch(page).press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeVisible();
    expect((await stub.calls()).routes).toEqual([]);
  });

  test("planning#336 a place outside Dhaka replaces a picked station with the same notice and asks for no walking route", async ({
    page,
  }) => {
    const stub = await open(page);
    // A picked station first: the outside place is the user's newer choice, so it replaces it (one current result).
    await placeSearch(page).fill("Farmgate");
    await expect(page.getByRole("option", { name: /Farmgate/u }).first()).toBeVisible();
    await placeSearch(page).press("ArrowDown");
    await placeSearch(page).press("Enter");
    await expect(page.getByRole("heading", { level: 2, name: "Farmgate" })).toBeVisible();
    await searchForPlace(page, "offshore");

    const notice = page.getByRole("group", { name: OUTSIDE_PLACE });
    await expect(notice).toBeVisible();
    await expect(notice.getByRole("button", { name: "Search for a place" })).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 2, name: "Farmgate" })).toHaveCount(0);
    const calls = await stub.calls();
    expect(calls.fetchFields).toEqual([["location"]]);
    expect(calls.routes).toEqual([]);

    // A place in Dhaka afterwards replaces the notice with its result and its one route.
    await searchForPlace(page, "motijheel");
    await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeFocused();
    await expect(notice).toHaveCount(0);
    await expect.poll(async () => (await stub.calls()).routes.length).toBe(1);
  });
});
