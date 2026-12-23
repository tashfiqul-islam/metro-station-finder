import type { Locator, Page } from "@playwright/test";

import { animationsSettled, expect, screenReady, test } from "./fixtures";
import { installMapsStub, placeSearch, searchForPlace } from "./maps-stub";

/**
 * planning#352: on a 390 x 844 phone, a sheet lowered to peek shows its useful part. After a place search that is the
 * result (the nearest station and the walk) at the sheet's top edge; before one, the heading and the search field.
 * At no height is a control cut in half under the handle. Synthetic place, Maps stub: no Google request.
 */
const ROUTE_TEXT = "about 1.2 km, 15 min · est.";

/** Where the element sits against the sheet's scroll area: inside it, wholly above it, or cut by its top edge. */
async function placement(target: Locator): Promise<"inside" | "above" | "cut" | "below"> {
  return target.evaluate((node) => {
    const own = node.getBoundingClientRect();
    const box = document.querySelector(".panel__scroll")?.getBoundingClientRect();
    if (box === undefined) throw new Error("no sheet");
    // One pixel of rounding either way.
    if (own.bottom <= box.top + 1) return "above";
    if (own.top < box.top - 1) return "cut";
    return own.bottom <= box.bottom + 1 ? "inside" : "below";
  });
}

/** The grip's ArrowDown makes the sheet smaller; pressed until it peeks, then the height change settles. */
async function lowerToPeek(page: Page): Promise<void> {
  const grip = page.getByRole("button", { name: /^Resize panel\./u });
  const app = page.locator(".app");
  await grip.focus();
  for (let press = 0; press < 2; press += 1) {
    if ((await app.getAttribute("data-snap")) === "peek") break;
    await grip.press("ArrowDown");
  }
  await expect(app).toHaveAttribute("data-snap", "peek");
  await animationsSettled(page);
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
});

test("planning#352 after a place search, the peeking sheet shows the result and cuts no control in half", async ({
  page,
}) => {
  await searchForPlace(page, "motijheel");
  const heading = page.getByRole("heading", { level: 2, name: "Motijheel" });
  await expect(heading).toBeFocused();
  await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
  await lowerToPeek(page);
  expect(await placement(heading)).toBe("inside");
  expect(await placement(page.getByText(ROUTE_TEXT))).toBe("inside");
  // The search field is out of view above the result, never half under the handle.
  expect(await placement(placeSearch(page))).toBe("above");
});

test("planning#352 before a result, the peeking sheet shows the heading and the search field in full", async ({
  page,
}) => {
  // The rider scrolls the peeking content down to the consent text, opens the sheet to half and lowers it again.
  await lowerToPeek(page);
  await page.locator(".panel__scroll").evaluate((node) => {
    node.scrollTop = 110;
  });
  await page.getByRole("button", { name: /^Resize panel\./u }).press("ArrowUp");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "half");
  await animationsSettled(page);
  await lowerToPeek(page);
  expect(await placement(page.getByRole("heading", { level: 1 }))).toBe("inside");
  expect(await placement(placeSearch(page))).toBe("inside");
});
