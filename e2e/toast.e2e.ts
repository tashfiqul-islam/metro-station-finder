import type { Locator, Page } from "@playwright/test";

import { animationsSettled, emulateMedia, expect, mediaMatches, test } from "./fixtures";
import { installMapsStub, searchForPlace } from "./maps-stub";

/**
 * The service worker's update prompt is a toast, styled on every route. A stubbed container already holds a waiting
 * worker, so no real worker is involved; the real takeover is in `offline-shell.e2e.ts`, and the toast's own timing in
 * `apps/web/src/shell/toast.test.tsx`.
 */

/** Replaces `navigator.serviceWorker` before any page script runs, and records what the page tells the worker. */
async function stubWaitingWorker(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const sent: unknown[] = [];
    Reflect.set(window, "sentToWorker", sent);
    const waiting = {
      state: "installed",
      postMessage: (message: unknown) => {
        sent.push(message);
      },
      addEventListener: () => {},
    };
    const registration = {
      active: {},
      waiting,
      installing: null,
      addEventListener: () => {},
      update: () => Promise.resolve(),
    };
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: {
        controller: {},
        register: () => Promise.resolve(registration),
        addEventListener: () => {},
      },
    });
  });
}

const prompt = (page: Page): Locator =>
  page.locator(".toast-region .toast").filter({ hasText: "A new version is ready." });

/** The prompt comes after the page has gone idle and a lazy chunk has arrived, so it can take longer than 5 s. */
const appears = (page: Page): Promise<void> =>
  expect(prompt(page)).toBeVisible({ timeout: 20_000 });

async function open(page: Page): Promise<void> {
  await stubWaitingWorker(page);
  await installMapsStub(page);
  await page.goto("/");
  await appears(page);
}

const sent = (page: Page): Promise<unknown> =>
  page.evaluate(() => Reflect.get(window, "sentToWorker") as unknown);

test.describe("service-worker toast", () => {
  // The blocked chunk is logged by the browser as a failed resource and by the app's error boundary, on purpose.
  test.describe("without the Nearby chunk", () => {
    test.use({
      allowedConsoleError:
        /Failed to load resource|Load failed|NS_ERROR|net::ERR|^Render error: TypeError$/u,
    });
    test("The update prompt is styled even when the Nearby chunk never loads", async ({ page }) => {
      await page.route(/\/assets\/Nearby-[^/]+\.(js|css)$/u, (route) => route.abort());
      await stubWaitingWorker(page);
      await installMapsStub(page);
      await page.goto("/");
      const toast = prompt(page);
      await appears(page);
      // Rules from toast.css, which the entry carries: they are not there if the CSS came with Nearby.
      await expect(toast).toHaveCSS("display", "flex");
      await expect(toast).toHaveCSS("border-radius", "18px");
      await expect(toast).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(toast.getByRole("button", { name: "Reload" })).toHaveCSS("font-weight", "700");
      await expect(page.locator(".toast-region")).toHaveCSS("position", "absolute");
    });
  });

  test.describe("over a home indicator", () => {
    test.use({ viewport: { width: 390, height: 844 } });
    test("The toast sits 20 px above the sheet, and the top card ends above the tab bar", async ({
      page,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "only Chromium can set the safe area, through CDP");
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34 } });
      await open(page);
      // 844 less both insets, the 84px tab bar and 16px of gaps; the empty panel also leaves the 124px card.
      await expect(page.locator(".top-card")).toHaveCSS("max-height", "663px");
      await expect(page.locator(".panel")).toHaveCSS("max-height", "539px");
      await searchForPlace(page, "motijheel");
      await expect(page.locator(".dir-summary__time")).toBeVisible();
      await animationsSettled(page);
      const toast = await page.locator(".toast-region").boundingBox();
      const sheet = await page.locator(".panel").boundingBox();
      if (toast === null || sheet === null) throw new Error("the toast or the sheet has no box");
      expect(sheet.y - (toast.y + toast.height)).toBeCloseTo(20, 0);
    });
  });

  test("Dismiss removes the prompt and tells the worker nothing", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Dismiss" }).click();
    await expect(prompt(page)).toHaveCount(0);
    expect(await sent(page)).toEqual([]);
  });

  test("Reload sends skip-waiting once and the prompt says it is updating", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Reload" }).click();
    await expect(page.locator(".toast-region")).toContainText("Updating…");
    expect(await sent(page)).toEqual([{ type: "skip-waiting" }]);
    await expect(page.getByRole("button", { name: "Reload" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Dismiss" })).toBeFocused();
  });

  // Light is covered by the axe check every test ends with.
  test("The prompt passes axe in dark", async ({ page }) => {
    await emulateMedia(page, { colorScheme: "dark" });
    await open(page);
    expect(await mediaMatches(page, "(prefers-color-scheme: dark)")).toBe(true);
  });

  test("The toast actions are the last stops in the focus order and Escape leaves the prompt alone", async ({
    page,
  }) => {
    await open(page);
    const order = await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLElement>(
          "button, a[href], input, select, textarea, [tabindex]:not([tabindex='-1'])",
        ),
      ]
        .filter((element) => element.getClientRects().length > 0)
        .map((element) => (element.closest(".toast-region") === null ? "page" : element.className)),
    );
    expect(order.slice(-2)).toEqual(["toast__action", "toast__close"]);
    expect(order.slice(0, -2)).not.toContain("toast__action");

    await page.getByRole("button", { name: "Reload" }).focus();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Dismiss" })).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Reload" })).toBeFocused();
    // Escape closes only the palette.
    await page.keyboard.press("Escape");
    await expect(prompt(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Reload" })).toBeFocused();
  });
});
