import type { Page } from "@playwright/test";

import { axeBuilder, expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

const SCREEN_CHUNK = "**/assets/Nearby-*.js";
const PENDING_CHUNK = "**/assets/LineScreen-*.js";
const FAILED = "This part of the page could not be loaded. Reload the page to try again.";

/** A failed chunk logs its error's fixed class name, and the browser logs the failed request. */
const EXPECTED_ERRORS =
  /^(Render error: TypeError|Failed to load resource.*|.*(net::ERR|Importing a module script failed|error loading dynamically imported module).*)$/u;

async function open(page: Page, theme: "light" | "dark"): Promise<void> {
  await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
  await installMapsStub(page);
}

test.describe("lazy section states", () => {
  test.use({ allowedConsoleError: EXPECTED_ERRORS });

  for (const theme of ["light", "dark"] as const) {
    test(`While a screen's chunk is pending it shows "Loading" in ${theme}, the route status alone speaks, and the screen replaces it`, async ({
      page,
    }) => {
      await open(page, theme);
      const gate = Promise.withResolvers<void>();
      // Every page arrives prerendered, so a rider meets the pending state only on an in-app move to a new screen.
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
  }

  test("When a screen's chunk cannot load the failure takes focus without an alert, and its button reloads the page", async ({
    page,
  }) => {
    await open(page, "dark");
    await page.route(SCREEN_CHUNK, (route) => route.abort());
    await page.goto("/");
    const region = page.getByRole("region", { name: FAILED });
    await expect(region).toBeFocused();
    await expect(region).toHaveAttribute("tabindex", "-1");
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(region.getByText(FAILED)).toBeVisible();
    // Tab from the focused container reaches its one button.
    await page.keyboard.press("Tab");
    const reload = page.getByRole("button", { name: "Reload the page" });
    await expect(reload).toBeFocused();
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
    await reload.click();
    await expect.poll(navigationType).toBe("reload");
    // The chunk is still blocked, so the reloaded page ends on the failure again.
    await expect(region).toBeVisible();
  });
});

test("A reload that cuts a lazy shell part's stylesheet short shows and reports no failure", async ({
  page,
}) => {
  await installMapsStub(page);
  // The map layer's stylesheet is held on the first page only, so the reload cancels it in flight. WebKit then fires
  // `error` on its link and the chunk's import is rejected, which the fixture would report from the console.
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
  // The old page must have its chance to react before the new one replaces it: the new document waits until the old page
  // has drawn two frames after the cancelled stylesheet, or 2 s where no engine reports the cancel to the page.
  await page.addInitScript(() => {
    document.addEventListener(
      "error",
      ({ target }) => {
        if (target instanceof HTMLLinkElement)
          requestAnimationFrame(() =>
            requestAnimationFrame(() => {
              console.log("the old page drew after a cancelled stylesheet");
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
          page.waitForEvent("console", (message) => message.text().startsWith("the old page drew")),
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
