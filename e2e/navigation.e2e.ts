import type { Page } from "@playwright/test";

import { expect, positionInUrl, screenReady, test } from "./fixtures";
import { installMapsStub, placeQuery, searchForPlace, stubGeolocation } from "./maps-stub";

/**
 * A navigation inside the app keeps the page (a marker on `window` proves no reload), sets the title, moves focus to
 * the screen's `h1` and announces the title once. No address ever carries a position or a place.
 */
const TITLE = "Nearest Metro station";
const BRAND = " · Metro Station Finder";
const heading = (page: Page) => page.getByRole("heading", { level: 1, name: TITLE });
const DEEP_LINK = "/line";
const DEEP_TITLE = "Line 6";
const deepHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: DEEP_TITLE, exact: true });
const home = (page: Page) => page.getByRole("link", { name: "Metro Station Finder, home" });
const announcement = (page: Page) => page.locator("output.route-status");

async function openDeepLink(page: Page): Promise<void> {
  await installMapsStub(page);
  await page.goto(DEEP_LINK);
  await screenReady(page);
  await expect(deepHeading(page)).toBeVisible();
  await page.evaluate(() => Reflect.set(window, "metroKept", true));
}

const kept = (page: Page) => page.evaluate(() => Reflect.get(window, "metroKept") === true);

test("A first load sets the title and moves no focus", async ({ page }) => {
  await openDeepLink(page);
  await expect(page).toHaveTitle(DEEP_TITLE + BRAND);
  await expect(deepHeading(page)).not.toBeFocused();
  await expect(announcement(page)).toHaveText("");
});

test("The Home link and Back navigate in the page, focus the h1 and announce the title once", async ({
  page,
}) => {
  await openDeepLink(page);
  await home(page).click();
  await expect(page).toHaveURL(/\/$/u);
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveTitle(TITLE + BRAND);
  await expect(announcement(page)).toHaveText(TITLE);
  expect(await kept(page)).toBe(true);

  await page.goBack();
  await expect(page).toHaveURL(/\/line$/u);
  await expect(deepHeading(page)).toBeFocused();
  await expect(page).toHaveTitle(DEEP_TITLE + BRAND);
  expect(await kept(page)).toBe(true);
});

const NEAR_UTTARA_NORTH = { lat: 23.87, lng: 90.367 } as const;

/** The URL after the journey, then after an in-page navigation from it. */
async function urlsAfter(page: Page): Promise<string[]> {
  const urls = [page.url()];
  // Nearby on a phone draws no Home link; the Nearby tab makes the same move there.
  if (await home(page).isVisible()) await home(page).click();
  else {
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: "Nearby", exact: true })
      .click();
  }
  await expect(heading(page)).toBeFocused();
  urls.push(page.url());
  return urls;
}

test("The URL guard catches a position in the path, query or fragment and ignores the host", () => {
  for (const url of ["/x?from=12.3%2C56.7", "/12.34,56.78", "/#1.5", "/?at=12%20,%2056"])
    expect(positionInUrl(`http://127.0.0.1:4173${url}`), url).toBe(true);
  for (const url of ["/", "/x?from=mirpur-11", "/deep/link"])
    expect(positionInUrl(`http://127.0.0.1:4173${url}`), url).toBe(false);
  // `+` is a space in a query, and other separators count too.
  for (const url of ["/?at=12+,+56", "/x?from=23-8712-90-3671", "/x/12_34"])
    expect(positionInUrl(`http://127.0.0.1:4173${url}`), url).toBe(true);
  expect(() => positionInUrl("http://127.0.0.1:4173/%E0%A4%A")).toThrow(URIError);
});

test("After a location fix, no position appears in the address", async ({ page }) => {
  await stubGeolocation(page, NEAR_UTTARA_NORTH);
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await page.locator("button.ns-locate").click();
  await expect(page.getByRole("heading", { level: 2, name: "Uttara North" })).toBeFocused();
  for (const url of await urlsAfter(page)) {
    expect(positionInUrl(url), url).toBe(false);
    for (const fragment of ["23.87", "90.367", "lat", "lng"]) expect(url).not.toContain(fragment);
  }
});

test("After a place is chosen, neither its text nor its position appears in the address", async ({
  page,
}) => {
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await searchForPlace(page, "uttara");
  await expect(page.getByRole("heading", { level: 2, name: "Uttara North" })).toBeVisible();
  const words = placeQuery("uttara").split(" ");
  for (const url of await urlsAfter(page)) {
    expect(positionInUrl(url), url).toBe(false);
    for (const word of [...words, encodeURIComponent(placeQuery("uttara"))])
      expect(url.toLowerCase()).not.toContain(word.toLowerCase());
  }
});
