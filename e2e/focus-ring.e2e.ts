import type { Locator, Page, TestInfo } from "@playwright/test";

import { animationsSettled, expect, mapReady, screenReady, test } from "./fixtures";
import {
  installMapsStub,
  placeOptions,
  placeQuery,
  searchForPlace,
  stubGeolocation,
} from "./maps-stub";

/**
 * Focus moved by the app draws a ring only when the last input was the keyboard; a tap or click leaves none. The error
 * fallback keeps its ring after any input.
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

/** The element holds focus, and draws a ring or not. */
async function expectFocusRing(page: Page, target: Locator, drawn: boolean): Promise<void> {
  await expect(target).toBeFocused();
  await animationsSettled(page);
  if (drawn) expect((await ring(target)).outline).toBe(true);
  else expect(await ring(target)).toEqual({ outline: false, shadow: false });
}

test.describe("focus ring after the app moves focus", () => {
  test("A tap or click on Use my location draws no ring on the heading, before and after typing", async ({
    page,
  }, info) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await press(locate(page), info);
    await expectFocusRing(page, resultName(page), false);
    await page.reload();
    await screenReady(page);
    await press(combo(page), info);
    await page.keyboard.type("moti");
    // Close the list first: in WebKit a press that starts while the open list closes lands beside the button.
    await page.keyboard.press("Escape");
    await press(locate(page), info);
    await expectFocusRing(page, resultName(page), false);
  });

  // The list keeps focus in the text field, so the field is still `:focus-visible` when the app moves focus.
  for (const [kind, text] of [
    ["station", "motijheel"],
    ["place", placeQuery("motijheel")],
  ] as const)
    test(`Typing a ${kind} then clicking or tapping its option draws no ring on the heading`, async ({
      page,
    }, info) => {
      await open(page);
      await press(combo(page), info);
      await page.keyboard.type(text);
      await press(
        kind === "place" ? placeOptions(page).first() : page.getByRole("option").first(),
        info,
      );
      await expectFocusRing(page, resultName(page), false);
    });

  test("Typing a station then pressing Enter draws a ring on the heading", async ({ page }) => {
    await open(page);
    await combo(page).focus();
    await page.keyboard.type("motijheel");
    await page.keyboard.press("Enter");
    await expectFocusRing(page, resultName(page), true);
  });

  test("Use my location from the keyboard draws a ring on the heading", async ({ page }) => {
    await stubGeolocation(page, NEAR_UTTARA_NORTH);
    await open(page);
    await locate(page).focus();
    await page.keyboard.press("Enter");
    await expectFocusRing(page, resultName(page), true);
    await expect(resultName(page)).toHaveCSS("outline-style", "solid");
  });

  test("Choosing a place with the keyboard draws a ring clear of the Bangla name under it", async ({
    page,
  }) => {
    await open(page);
    await searchForPlace(page, "motijheel");
    await expectFocusRing(page, resultName(page), true);
    const gap = await resultName(page).evaluate((heading) => {
      const { outlineOffset, outlineWidth } = getComputedStyle(heading);
      const reach = Number.parseFloat(outlineOffset) + Number.parseFloat(outlineWidth);
      const under = heading.nextElementSibling?.getBoundingClientRect().top ?? 0;
      return under - heading.getBoundingClientRect().bottom - reach;
    });
    expect(gap).toBeGreaterThanOrEqual(0);
  });

  test("The out-of-area notice shows no ring after a tap or click on a place", async ({
    page,
  }, info) => {
    await open(page);
    const action = outsideAction(page);
    await press(combo(page), info);
    await page.keyboard.type(placeQuery("offshore"));
    await press(placeOptions(page).first(), info);
    await expect(action).toBeFocused();
    await animationsSettled(page);
    expect((await ring(action)).outline).toBe(false);
  });

  test("The out-of-area notice shows a ring after a keyboard choice", async ({ page }) => {
    await open(page);
    await searchForPlace(page, "offshore");
    await expectFocusRing(page, outsideAction(page), true);
  });

  test("The ring on Walk and Car is drawn whole, inside the button", async ({ page }) => {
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

    test("The error fallback keeps its ring after a pointer action", async ({ page }, info) => {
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
