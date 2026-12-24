import type { Locator, Page, TestInfo } from "@playwright/test";

import { expect, mapReady, screenReady, test } from "./fixtures";
import {
  installMapsStub,
  placeOptions,
  placeQuery,
  searchForPlace,
  stubGeolocation,
} from "./maps-stub";

/**
 * METRO-118: script-moved focus (the result heading) draws a ring only when the last input was the keyboard
 * (`:focus-visible`); a tap or click leaves no ring. The error fallback keeps its forced ring after any input.
 * Computed style is asserted, not screenshots. Synthetic coordinates only; no real Google call.
 */
const NEAR_UTTARA_NORTH = { lat: 23.87, lng: 90.367 } as const;
const MAP_NAME = "Schematic map of MRT Line 6";

const locate = (page: Page): Locator => page.locator("button.ns-locate");
const combo = (page: Page): Locator =>
  page.getByRole("combobox", { name: "Search a place or station" });
const resultName = (page: Page): Locator =>
  page.locator("h2:is(.result__name, .dir-station__name)");

/** The out-of-area notice's one action, which takes focus. */
const outsideAction = (page: Page): Locator =>
  page
    .getByRole("group", { name: /That place is outside Dhaka/u })
    .getByRole("button", { name: "Search for a place" });

async function open(page: Page): Promise<void> {
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(locate(page)).toBeVisible();
}

/** A tap on a touch-emulated project (mobile-chrome), a click elsewhere. */
async function press(target: Locator, info: TestInfo): Promise<void> {
  if (info.project.use.hasTouch === true) await target.tap();
  else await target.click();
}

/** Whether the element draws an outline or a box-shadow ring right now. */
async function ring(target: Locator): Promise<{ outline: boolean; shadow: boolean }> {
  return target.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outline: style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) > 0,
      shadow: style.boxShadow !== "none",
    };
  });
}

async function animationsEnded(page: Page): Promise<unknown> {
  return page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  );
}

test.describe("focus ring after script-moved focus (METRO-118)", () => {
  test("METRO-118 a tap or click on Use my location moves focus to the heading and draws no ring", async ({
    page,
  }, info) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await press(locate(page), info);
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect(await ring(resultName(page))).toEqual({ outline: false, shadow: false });
  });

  test("METRO-118 picking a station with the pointer moves focus to the heading and draws no ring", async ({
    page,
  }, info) => {
    await open(page);
    await press(combo(page), info);
    // `fill` types no key, so the last input stays the pointer.
    await combo(page).fill("motijheel");
    await press(
      page.getByRole("listbox", { name: "Suggestions" }).getByRole("option").first(),
      info,
    );
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect(await ring(resultName(page))).toEqual({ outline: false, shadow: false });
  });

  // Real use: the user types with the keyboard, then points. The listbox keeps focus in the text field (a
  // mousedown on an option is cancelled), so the field is still `:focus-visible` when script moves focus.
  test("METRO-118 typing a station then clicking or tapping the option draws no ring on the heading", async ({
    page,
  }, info) => {
    await open(page);
    await press(combo(page), info);
    await page.keyboard.type("motijheel");
    await press(
      page.getByRole("listbox", { name: "Suggestions" }).getByRole("option").first(),
      info,
    );
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect(await ring(resultName(page))).toEqual({ outline: false, shadow: false });
  });

  test("METRO-118 typing in the picker then pressing Use my location with the pointer draws no ring on the heading", async ({
    page,
  }, info) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await press(combo(page), info);
    await page.keyboard.type("moti");
    // Close the list first: in WebKit a press that starts while the open list is dismissing lands on the
    // panel, not the button (the layout moves between mousedown and mouseup; measured, pre-existing, unrelated).
    await page.keyboard.press("Escape");
    await press(locate(page), info);
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect(await ring(resultName(page))).toEqual({ outline: false, shadow: false });
  });

  test("METRO-118 typing a station then pressing Enter draws a ring on the heading", async ({
    page,
  }) => {
    await open(page);
    await combo(page).focus();
    await page.keyboard.type("motijheel");
    await page.keyboard.press("Enter");
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect((await ring(resultName(page))).outline).toBe(true);
  });

  test("METRO-118 Use my location from the keyboard moves focus to the heading and draws a ring", async ({
    page,
  }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await locate(page).focus();
    await page.keyboard.press("Enter");
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect((await ring(resultName(page))).outline).toBe(true);
    await expect(resultName(page)).toHaveCSS("outline-style", "solid");
  });

  test("METRO-118 picking a station from the keyboard moves focus to the heading and draws a ring", async ({
    page,
  }) => {
    await open(page);
    await combo(page).focus();
    await combo(page).fill("motijheel");
    await page.keyboard.press("Enter");
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect((await ring(resultName(page))).outline).toBe(true);
  });

  test("planning#372 typing a place then clicking or tapping the option draws no ring on the station's name", async ({
    page,
  }, info) => {
    await open(page);
    await press(combo(page), info);
    await page.keyboard.type(placeQuery("motijheel"));
    await press(placeOptions(page).first(), info);
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect(await ring(resultName(page))).toEqual({ outline: false, shadow: false });
  });

  test("planning#372 choosing a place with the keyboard draws a ring clear of the Bangla name under it", async ({
    page,
  }) => {
    await open(page);
    await searchForPlace(page, "motijheel");
    await expect(resultName(page)).toBeFocused();
    await animationsEnded(page);
    expect((await ring(resultName(page))).outline).toBe(true);
    const gap = await resultName(page).evaluate((heading) => {
      const { outlineOffset, outlineWidth } = getComputedStyle(heading);
      const reach = Number.parseFloat(outlineOffset) + Number.parseFloat(outlineWidth);
      const under = heading.nextElementSibling?.getBoundingClientRect().top ?? 0;
      return under - heading.getBoundingClientRect().bottom - reach;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
  });

  test("planning#373 the out-of-area notice shows no ring after a tap or click on a place", async ({
    page,
  }, info) => {
    await open(page);
    const action = outsideAction(page);
    await press(combo(page), info);
    await page.keyboard.type(placeQuery("offshore"));
    await press(placeOptions(page).first(), info);
    await expect(action).toBeFocused();
    await animationsEnded(page);
    expect((await ring(action)).outline).toBe(false);
  });

  test("planning#373 the out-of-area notice shows a ring after a keyboard choice", async ({
    page,
  }) => {
    await open(page);
    await searchForPlace(page, "offshore");
    const action = outsideAction(page);
    await expect(action).toBeFocused();
    await animationsEnded(page);
    expect((await ring(action)).outline).toBe(true);
  });

  test("planning#372 the ring on Walk and Car is drawn whole, inside the button", async ({
    page,
  }) => {
    await open(page);
    await searchForPlace(page, "motijheel");
    const walk = page.getByRole("button", { name: /^Walk/u });
    await walk.focus();
    const reach = await walk.evaluate((node) => {
      const { outlineOffset, outlineWidth } = getComputedStyle(node);
      return Number.parseFloat(outlineOffset) + Number.parseFloat(outlineWidth);
    });
    expect((await ring(walk)).outline).toBe(true);
    expect(reach).toBeLessThanOrEqual(0);
  });

  test.describe("error fallback", () => {
    test.use({ allowedConsoleError: /^Render error: TypeError$/u });

    test("METRO-118 the error fallback keeps its ring after a pointer action", async ({
      page,
    }, info) => {
      await stubGeolocation(page, NEAR_UTTARA_NORTH);
      await page.addInitScript(`
        const original = Number.prototype.toFixed;
        Number.prototype.toFixed = function (...rest) {
          if (globalThis.failDistanceFormat === true) throw new TypeError("synthetic");
          return original.apply(this, rest);
        };
      `);
      await open(page);
      await page.evaluate(() => Reflect.set(globalThis, "failDistanceFormat", true));
      await press(locate(page), info);
      const alert = page.getByRole("alert", { name: "Something went wrong" });
      await expect(alert).toBeFocused();
      expect((await ring(alert)).outline).toBe(true);
      await expect(alert).toHaveCSS("outline-width", "3px");
    });
  });
});
