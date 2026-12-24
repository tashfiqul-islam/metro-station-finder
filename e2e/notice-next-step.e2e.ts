import type { Page } from "@playwright/test";

import { expect, screenReady, test } from "./fixtures";
import { installMapsStub, placeQuery, placeSearch, stubGeolocation } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/** A location notice names only a next step that works right now: searching while places load, else picking a station. */
const LEAD = "Location is turned off. ";
const SEARCH = LEAD + "Search for a place instead.";
const PICK = LEAD + "Pick a station instead.";

const locate = (page: Page) => page.locator("button.ns-locate");
const notice = (page: Page, name: string) => page.getByRole("group", { name });
const searchAction = (page: Page) => page.getByRole("button", { name: "Search for a place" });

async function open(page: Page, scriptFails = false): Promise<MapsStub> {
  await stubGeolocation(page, "denied");
  const stub = await installMapsStub(page, { scriptFails, holdScript: scriptFails });
  await page.goto("/");
  await screenReady(page);
  await expect(locate(page)).toBeVisible();
  return stub;
}

/**
 * Starts a Maps load that fails once the test releases the held script. Pressing "Use my location" then moves focus to
 * the notice's search action, which is removed under the focus when the load fails.
 */
async function startLoadThatFailsLater(page: Page): Promise<void> {
  await placeSearch(page).fill(placeQuery("uttara"));
  await locate(page).click();
  await expect(notice(page, SEARCH).getByRole("button")).toBeFocused();
}

test("With no connection a notice names picking a station, and names searching once the connection returns", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Reflect.set(window, "__connected", false);
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => Reflect.get(window, "__connected") !== false,
    });
  });
  await open(page);
  await locate(page).click();
  // No action is left in the notice, so the notice itself takes focus.
  await expect(notice(page, PICK)).toBeFocused();
  await expect(searchAction(page)).toHaveCount(0);
  await expect(page.locator(".notice[data-size='sm']")).toContainText(
    "Place search returns when you reconnect.",
  );
  await page.evaluate(() => {
    Reflect.set(window, "__connected", true);
    window.dispatchEvent(new Event("online"));
  });
  await expect(notice(page, SEARCH)).toBeVisible();
  await expect(searchAction(page)).toBeVisible();
  await expect(notice(page, PICK)).toHaveCount(0);
});

test.describe("when the Maps script cannot load", () => {
  test.use({ allowedConsoleError: /Failed to load resource|ERR_FAILED/u });

  test("When place search fails under the focused search action, the notice changes its step and takes focus", async ({
    page,
  }) => {
    const stub = await open(page, true);
    await startLoadThatFailsLater(page);
    stub.releaseScript();
    await expect(notice(page, PICK)).toBeVisible({ timeout: 15_000 });
    await expect(searchAction(page)).toHaveCount(0);
    await expect(notice(page, SEARCH)).toHaveCount(0);
    await expect(notice(page, PICK)).toBeFocused();
  });

  test("When place search fails while focus is on the page, the notice does not take focus", async ({
    page,
  }) => {
    const stub = await open(page, true);
    await startLoadThatFailsLater(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    stub.releaseScript();
    await expect(notice(page, PICK)).toBeVisible({ timeout: 15_000 });
    await expect(page.locator("body")).toBeFocused();
  });
});
