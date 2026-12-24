import type { Locator, Page } from "@playwright/test";

import { animationsSettled, expect, screenReady, test } from "./fixtures";
import { installMapsStub, searchForPlace, stubGeolocation } from "./maps-stub";

/**
 * planning#352: on a 390 x 844 phone, a sheet lowered to peek shows its useful part. After a place search that is the
 * result (the nearest station and the walk) at the sheet's top edge; before one, the heading and the search field.
 * At no height is a control cut in half under the handle. Synthetic place, Maps stub: no Google request.
 */
/** planning#355: the directions sheet's summary of the walk. */
const summary = (page: Page): Locator => page.locator(".dir-summary__time");

/** planning#354: Google's walking-route warning, shown with the walk. */
const WALK_WARNING = "Walking routes are in beta and can miss clear sidewalks or paths.";

/**
 * Every control or card of the sheet's content (the floating card is not in the sheet) that its top edge cuts
 * (planning#349: no control or card edge at the sheet's top edge).
 */
async function cutControls(page: Page): Promise<number> {
  return page.evaluate(() => {
    const box = document.querySelector(".panel__scroll")?.getBoundingClientRect();
    if (box === undefined) throw new Error("no sheet");
    return [
      ...document.querySelectorAll(
        [
          ".panel__scroll a",
          ".panel__scroll button",
          ".panel__scroll select",
          ".panel__scroll .result",
          ".panel__scroll .result__fare",
          ".panel__scroll .notice",
          ".panel__scroll .also__card",
        ].join(", "),
      ),
    ]
      .filter((node) => node.closest(".top-card") === null)
      .filter((node) => {
        const own = node.getBoundingClientRect();
        return own.top < box.top - 1 && own.bottom > box.top + 1;
      }).length;
  });
}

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

test("planning#352, planning#355 after a place search, the peeking sheet shows the station and the time and cuts no control in half", async ({
  page,
}) => {
  await searchForPlace(page, "motijheel");
  const heading = page.getByRole("heading", { level: 2, name: "Motijheel" });
  await expect(heading).toBeFocused();
  await expect(summary(page)).toHaveText("15 min");
  // The directions view settles at peek by itself.
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await animationsSettled(page);
  expect(await placement(heading)).toBe("inside");
  expect(await placement(summary(page))).toBe("inside");
  expect(await placement(page.getByText(WALK_WARNING))).toBe("inside");
  expect(await cutControls(page)).toBe(0);
  // Half and back: the same.
  await page.getByRole("button", { name: /^Resize panel\./u }).press("ArrowUp");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "half");
  await animationsSettled(page);
  await lowerToPeek(page);
  expect(await placement(heading)).toBe("inside");
  expect(await cutControls(page)).toBe(0);
});

test("planning#352, planning#355 a notice peeks in full, its action uncut, and at rest no sheet is drawn", async ({
  page,
}) => {
  await expect(page.locator(".app")).toHaveAttribute("data-sheet", "none");
  await expect(page.getByRole("button", { name: /^Resize panel\./u })).toHaveCount(0);
  await stubGeolocation(page, "denied");
  await page.reload();
  await screenReady(page);
  await page.getByRole("button", { name: "Use my location" }).click();
  const notice = page.getByRole("group", { name: /Location is turned off/u });
  await expect(notice).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await animationsSettled(page);
  expect(await placement(notice)).toBe("inside");
  expect(await cutControls(page)).toBe(0);
});
