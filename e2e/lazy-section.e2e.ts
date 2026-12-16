import type { Page } from "@playwright/test";

import { axeBuilder, expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

const SCREEN_CHUNK = "**/assets/Nearby-*.js";
const PENDING_CHUNK = "**/assets/LineScreen-*.js";
const FAILED = "This part of the page could not be loaded. Reload the page to try again.";

/** A failed chunk load logs its fixed class name from the root callback, and the browser logs the failed request. */
const EXPECTED_ERRORS =
  /^(Render error: TypeError|Failed to load resource.*|.*(net::ERR|Importing a module script failed|error loading dynamically imported module).*)$/u;

async function open(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
  await installMapsStub(page);
}

test.describe("lazy section states (METRO-159)", () => {
  test.use({ allowedConsoleError: EXPECTED_ERRORS });

  for (const theme of ["light", "dark"] as const) {
    test(`METRO-159 while the screen chunk is pending the screen shows "Loading", announced once by the route status, then the screen replaces it in ${theme}`, async ({
      page,
    }) => {
      await open(page, theme);
      const gate = Promise.withResolvers<void>();
      // planning#244, planning#300 (ADR-0037): every route's page arrives with its screen prerendered, and a link with
      // a query renders once its screen is in, so no page load shows a pending screen. The pending state is checked
      // where a rider meets it: an in-app move to a screen not visited yet (Line from Nearby), its chunk parked. After
      // a navigation the route status names the screen and the pending box is silent, one announcement per navigation
      // (planning#160); the first load's speaking pending status is `AppRoutes.loading.test.tsx`'s to check.
      await page.route(PENDING_CHUNK, async (route) => {
        await gate.promise;
        await route.continue();
      });
      try {
        await page.goto("/");
        await screenReady(page);
        await page
          .getByRole("navigation", { name: "Sections" })
          .getByRole("link", { name: "Line", exact: true })
          .click();
        const pending = page.getByRole("main").locator(".lazy");
        await expect(pending).toHaveText("Loading");
        await expect(pending).not.toHaveRole("status");
        await expect(page.locator("output.route-status")).toHaveRole("status");
        await expect(page.locator("output.route-status")).toHaveText("Line 6");
        await expect(pending.locator(".lazy__bars")).toHaveAttribute("aria-hidden", "true");
        expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
        gate.resolve();
        await expect(
          page.getByRole("heading", { level: 1, name: "Line 6", exact: true }),
        ).toBeVisible();
        await expect(pending).toBeHidden();
      } finally {
        // Release the parked request even when an assertion failed, so the failure is reported, not a teardown stall.
        gate.resolve();
      }
    });

    test(`METRO-159 when the screen chunk cannot load the failure takes focus, is not an alert and passes axe in ${theme}`, async ({
      page,
    }) => {
      await open(page, theme);
      await page.route(SCREEN_CHUNK, (route) => route.abort());
      await page.goto("/");
      const region = page.getByRole("region", { name: FAILED });
      await expect(region).toBeFocused();
      await expect(region).toHaveAttribute("tabindex", "-1");
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect(region.getByText(FAILED)).toBeVisible();
      // Tab from the focused container reaches its one button.
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Reload the page" })).toBeFocused();
      expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
    });
  }

  test("METRO-159 the Reload button reloads the document", async ({ page }) => {
    await open(page, "light");
    await page.route(SCREEN_CHUNK, (route) => route.abort());
    await page.goto("/");
    await expect(page.getByRole("region", { name: FAILED })).toBeFocused();
    // While the page reloads the old execution context goes away: a failed read counts as "not yet".
    const navigationType = (): Promise<string | null> =>
      page
        .evaluate(
          () =>
            performance
              .getEntriesByType("navigation")
              .map((entry) => (entry instanceof PerformanceNavigationTiming ? entry.type : null))
              .at(0) ?? null,
        )
        .catch(() => null);
    expect(await navigationType()).toBe("navigate");
    await page.getByRole("button", { name: "Reload the page" }).click();
    // The same document does not retry the import: only a reload does. Whether the reloaded page then gets the
    // chunk is the browser's cache (WebKit reuses the failed load, Unverified), so only the reload is asserted.
    await expect.poll(navigationType).toBe("reload");
    // The reloaded page (the chunk is still blocked) shows the failure again: end on a settled page, not mid-load.
    await expect(page.getByRole("region", { name: FAILED })).toBeVisible();
  });
});

test("planning#268 a reload that cuts a deferred shell part's stylesheet short shows and reports no failure", async ({
  page,
}) => {
  await installMapsStub(page);
  // The map layer's stylesheet, requested with the shell, is held on the first page only, so the reload cancels
  // it in flight; WebKit then fires `error` on its link and Vite rejects the chunk's import. The reloaded page
  // gets it. The fixture fails the test on any console error, such as the root callback's "Render error".
  const { promise: held, resolve: hold } = Promise.withResolvers<void>();
  let first = true;
  await page.route(/\/assets\/MapLayer-[^/]+\.css$/u, async (route) => {
    if (!first) {
      await route.continue();
      return;
    }
    first = false;
    hold();
  });
  // The old page must have its chance to react before the new one replaces it: its document request waits until the
  // old page has drawn two frames after a cancelled stylesheet (the boundary's render has run by then), or 2 s pass
  // where no engine cancels the load in a way the page sees.
  await page.addInitScript(() => {
    document.addEventListener(
      "error",
      ({ target }) => {
        if (target instanceof HTMLLinkElement)
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              console.log("planning#268 the old page drew after a cancelled stylesheet");
            }),
          );
      },
      true,
    );
  });
  let documents = 0;
  await page.route(
    (url) => url.pathname === "/",
    async (route) => {
      documents += 1;
      if (documents > 1)
        await Promise.race([
          page.waitForEvent("console", (message) => message.text().startsWith("planning#268")),
          new Promise((resolve) => setTimeout(resolve, 2000)),
        ]);
      await route.continue();
    },
  );
  // `commit`: the held stylesheet must not be something the `load` event waits for (Firefox waits for it).
  await page.goto("/", { waitUntil: "commit" });
  await held;
  await expect(page.getByRole("region", { name: FAILED })).toHaveCount(0);
  await page.reload();
  await screenReady(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  // The map layer loaded on the reloaded page.
  await expect(page.getByRole("application", { name: /^Schematic map/u })).toBeVisible();
  await expect(page.getByRole("region", { name: FAILED })).toHaveCount(0);
});
