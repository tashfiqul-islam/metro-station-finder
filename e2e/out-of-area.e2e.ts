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
 * A position or place outside the Dhaka area gets a notice instead of a nearest station, and asks for no walking route.
 * Synthetic points in the open Atlantic stand for "far outside Dhaka".
 */
const OUTSIDE =
  "That location is outside Dhaka. Stations are found only for places in Dhaka city. Search for a place instead.";
/** After a place search the notice does not suggest searching for a place. */
const OUTSIDE_PLACE =
  "That place is outside Dhaka. Stations are found only for places in Dhaka city. Try a place in Dhaka.";

async function open(page: Page): Promise<MapsStub> {
  const stub = await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await expect(page.locator("button.ns-locate")).toBeVisible();
  return stub;
}

test("A device position far outside Dhaka shows the notice, no station and no walking route", async ({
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
  expect((await stub.calls()).routes).toEqual([]);

  // The notice's action moves focus to the search field, where a station name still works.
  await notice.getByRole("button", { name: "Search for a place" }).click();
  await expect(placeSearch(page)).toBeFocused();
  await placeSearch(page).fill("Motijheel");
  await expect(page.getByRole("option", { name: /Motijheel/u }).first()).toBeVisible();
  await placeSearch(page).press("ArrowDown");
  await placeSearch(page).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeVisible();
  expect((await stub.calls()).routes).toEqual([]);
});

test("A place outside Dhaka replaces a picked station with the notice and asks for no walking route", async ({
  page,
}) => {
  const stub = await open(page);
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
  await expect(page.getByRole("region", { name: "Directions" })).toHaveCount(0);
  await expect(page.locator(".line-map svg.map desc")).toContainText("All 16 stations");
  const calls = await stub.calls();
  expect(calls.fetchFields).toEqual([["location"]]);
  expect(calls.routes).toEqual([]);

  // A place in Dhaka afterwards replaces the notice with its result and its one route.
  await searchForPlace(page, "motijheel");
  await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeFocused();
  await expect(notice).toHaveCount(0);
  await expect.poll(async () => (await stub.calls()).routes.length).toBe(1);
});
