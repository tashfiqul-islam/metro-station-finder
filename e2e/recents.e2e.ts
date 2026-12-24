import type { Locator, Page } from "@playwright/test";

import { axeBuilder, expect, fontsLoaded, screenReady, test } from "./fixtures";
import { installMapsStub, placeSearch, searchForPlace } from "./maps-stub";

/**
 * planning#308: Recent in the place-search field. A station picked in search is kept on the device as its id
 * (`msf:v1:recents`), never a place and never a coordinate; the focused empty field lists the recents as a listbox
 * group, and Settings clears them with Undo. Synthetic places only, through the Maps stub.
 */
const KEY = "msf:v1:recents";
const recentOptions = (page: Page): Locator =>
  page.getByRole("group", { name: "Recent stations", exact: true }).getByRole("option");
const stored = (page: Page): Promise<string | null> =>
  page.evaluate((key) => localStorage.getItem(key), KEY);

async function open(page: Page, path = "/"): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Types a station's name and picks it with Enter (the first station is active while typing). */
async function pickStation(page: Page, text: string, name: string): Promise<void> {
  const field = placeSearch(page);
  await field.fill(text);
  await expect(
    page.getByRole("group", { name: "Stations", exact: true }).getByRole("option").first(),
  ).toContainText(name);
  await field.press("Enter");
  await expect(field).toHaveValue(name);
}

test("planning#308 a station picked in search is listed under Recent after a reload, and the keyboard picks it", async ({
  page,
}) => {
  await open(page);
  await pickStation(page, "farm", "Farmgate");
  await pickStation(page, "agar", "Agargaon");
  expect(await stored(page)).toBe("agargaon farmgate");
  // The picked station shows its fares in the mono face: a reload during its download is a console error in Firefox.
  await fontsLoaded(page);
  await page.reload();
  await screenReady(page);
  const field = placeSearch(page);
  await field.focus();
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await expect(recentOptions(page)).toHaveCount(2);
  await expect(recentOptions(page).first()).toContainText("Agargaon");
  await expect(recentOptions(page).nth(1)).toContainText("Farmgate");
  // Recents are our own station data: no Google attribution row.
  await expect(page.locator(".search__attr")).toHaveCount(0);
  const results = await axeBuilder(page).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
  await field.press("ArrowDown");
  await field.press("ArrowDown");
  await expect(recentOptions(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await field.press("Enter");
  await expect(field).toHaveValue("Farmgate");
  expect(await stored(page)).toBe("farmgate agargaon");
});

test("planning#308 privacy: a picked place is never kept, and the stored value holds no coordinate-like number", async ({
  page,
}) => {
  await open(page);
  await pickStation(page, "mirpur 11", "Mirpur 11");
  await searchForPlace(page, "uttara");
  // planning#355: the directions card names the place as the end (planning#371).
  await expect(page.getByRole("button", { name: "To: Uttara Area, change the end" })).toBeVisible();
  const value = (await stored(page)) ?? "";
  expect(value).toBe("mirpur-11");
  expect(value).not.toMatch(/\d[\s.,;:_+\-/|~*]+\d/u);
  const keys = await page.evaluate(() => Object.keys(localStorage));
  for (const key of keys) {
    const text = await page.evaluate((name) => localStorage.getItem(name) ?? "", key);
    expect(text, key).not.toMatch(/Uttara Area|\d+\.\d{3,}/u);
  }
});

test("planning#308 Settings clears the recents, Undo puts them back, and Tab reaches the button with a ring", async ({
  page,
}) => {
  await open(page);
  await pickStation(page, "farm", "Farmgate");
  await page.getByRole("navigation").getByRole("link", { name: "Settings", exact: true }).click();
  const clear = page.getByRole("button", { name: "Clear recent stations", exact: true });
  await expect(clear).toBeVisible();
  // Arrival by a link focuses the h1; wait for it, so that focus cannot land after the one set below.
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings", exact: true }),
  ).toBeFocused();
  const normal = page.getByRole("radio", { name: "Normal", exact: true });
  await normal.focus();
  await expect(normal).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(clear).toBeFocused();
  expect(await clear.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  await expect(page.locator(".toast")).toContainText("Recent stations cleared");
  expect(await stored(page)).toBe("");
  await page.locator(".toast").getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page)).toBe("farmgate");
  await clear.click();
  await expect.poll(() => stored(page)).toBe("");
  await page.getByRole("navigation").getByRole("link", { name: "Nearby", exact: true }).click();
  const field = placeSearch(page);
  await field.fill("");
  await field.focus();
  await expect(recentOptions(page)).toHaveCount(0);
  await expect(field).toHaveAttribute("aria-expanded", "false");
});

test("planning#355 on a phone, focus that opens the recents shows them in the floating card, the first in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((key) => localStorage.setItem(key, "motijheel agargaon"), KEY);
  await open(page);
  const field = placeSearch(page);
  await field.focus();
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".app")).toHaveAttribute("data-sheet", "none");
  await expect(recentOptions(page).first()).toContainText("Motijheel");
  await expect(recentOptions(page).first()).toBeInViewport({ ratio: 1 });
});
