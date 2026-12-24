import type { Page } from "@playwright/test";

import { expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest, readStyling, stylesheetProblems } from "./stylesheets";

/**
 * The stylesheet rules of `stylesheets.ts` hold on each screen as it is shown, and fail when a stylesheet is planted
 * twice, belongs to another screen or never loads.
 */
const FARE_SCREEN = "src/features/fare/FareScreen.tsx";
const SETTINGS_SCREEN = "src/features/settings/SettingsScreen.tsx";

const tab = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name, exact: true });

async function openNearby(page: Page): Promise<void> {
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
}

/** Adds a `<link rel="stylesheet">` to the page and waits until it has loaded or failed, as a chunk's own link would. */
async function plant(page: Page, href: string): Promise<void> {
  await page.evaluate(
    async (path) =>
      new Promise((resolve) => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = path;
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", resolve, { once: true });
        document.head.append(link);
      }),
    href,
  );
}

test("Each screen loads its own stylesheets only when it is shown", async ({ page }) => {
  await openNearby(page);
  const manifest = builtManifest();
  expect(stylesheetProblems(await readStyling(page), manifest, [NEARBY_SCREEN])).toEqual([]);
  // A kept screen stays loaded with its stylesheets; each new one brings its own and nothing else's.
  await tab(page, "Fare").click();
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  expect(
    stylesheetProblems(await readStyling(page), manifest, [NEARBY_SCREEN, FARE_SCREEN]),
  ).toEqual([]);
  await tab(page, "Settings").click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings", exact: true }),
  ).toBeVisible();
  expect(
    stylesheetProblems(await readStyling(page), manifest, [
      NEARBY_SCREEN,
      FARE_SCREEN,
      SETTINGS_SCREEN,
    ]),
  ).toEqual([]);
});

test("Nearby is styled in the commit that draws it while another chunk's stylesheet still loads", async ({
  page,
}) => {
  // The field's height as the screen is inserted, before any frame: a MutationObserver runs at that commit's end.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const field = document.querySelector("#place-search-input");
      if (field === null) return;
      observer.disconnect();
      document.documentElement.dataset["fieldAtCommit"] = String(
        field.getBoundingClientRect().height,
      );
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  // WebKit applies no newly loaded stylesheet while another is loading, which once drew the field unstyled. The order
  // is made certain: the map layer's stylesheet is held until the screen shows or 2 s pass, and the screen's own waits
  // for the map's request.
  const h1 = page.getByRole("heading", { level: 1, name: "Nearest Metro station" });
  const { promise: mapRequest, resolve: mapRequested } = Promise.withResolvers<void>();
  let mapHeld = 0;
  await page.route(/\/assets\/MapLayer-[^/]+\.css$/u, async (route) => {
    mapHeld += 1;
    mapRequested();
    await Promise.race([h1.waitFor(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    await route.continue();
  });
  let screenHeld = 0;
  await page.route(/\/assets\/Nearby-[^/]+\.css$/u, async (route) => {
    screenHeld += 1;
    await mapRequest;
    await route.continue();
  });
  // `/` arrives prerendered, so React draws Nearby only when a rider comes from another screen: start on Line.
  await installMapsStub(page);
  await page.goto("/line");
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: "Line 6" })).toBeVisible();
  await tab(page, "Nearby").click();
  await expect(h1).toBeVisible();
  // Both handlers ran: a renamed stylesheet would leave the order to chance and the test passing vacuously.
  expect(mapHeld).toBeGreaterThan(0);
  expect(screenHeld).toBeGreaterThan(0);
  const field = page.locator("#place-search-input");
  const styled = await field.evaluate((element) => element.getBoundingClientRect().height);
  expect(styled).toBeGreaterThanOrEqual(44);
  expect(await page.locator("html").getAttribute("data-field-at-commit")).toBe(String(styled));
});

test("The section nav is styled in the commit that draws it while another chunk's stylesheet still loads", async ({
  page,
}) => {
  // A tab's height as the nav is inserted, before any frame: a MutationObserver runs at that commit's end.
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const item = document.querySelector(".tabs__item");
      if (item === null) return;
      observer.disconnect();
      document.documentElement.dataset["tabAtCommit"] = String(item.getBoundingClientRect().height);
    });
    observer.observe(document, { childList: true, subtree: true });
  });
  // The same order as above, with the nav's stylesheet: the map's is held until the nav shows or 2 s pass.
  const nav = page.getByRole("navigation", { name: "Sections" });
  const { promise: mapRequest, resolve: mapRequested } = Promise.withResolvers<void>();
  let mapHeld = 0;
  await page.route(/\/assets\/MapLayer-[^/]+\.css$/u, async (route) => {
    mapHeld += 1;
    mapRequested();
    await Promise.race([nav.waitFor(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    await route.continue();
  });
  let navHeld = 0;
  await page.route(/\/assets\/SectionNav-[^/]+\.css$/u, async (route) => {
    navHeld += 1;
    await mapRequest;
    await route.continue();
  });
  await openNearby(page);
  await nav.waitFor();
  // Both handlers ran: a renamed stylesheet would leave the order to chance and the test passing vacuously.
  expect(mapHeld).toBeGreaterThan(0);
  expect(navHeld).toBeGreaterThan(0);
  const styled = await tab(page, "Nearby").evaluate(
    (element) => element.getBoundingClientRect().height,
  );
  expect(styled).toBeGreaterThanOrEqual(38);
  expect(await page.locator("html").getAttribute("data-tab-at-commit")).toBe(String(styled));
  // The map's handler may still be waiting for the nav: a test that ends first fails it.
  await page.unrouteAll({ behavior: "wait" });
});

test.describe("a planted stylesheet that does not exist", () => {
  // The browser reports the planted file's 404, or refuses its MIME type, on the console.
  test.use({ allowedConsoleError: /404|planted-missing\.css/u });

  test("A stylesheet loaded twice, of another screen, or never loaded fails the rules", async ({
    page,
  }) => {
    await openNearby(page);
    const manifest = builtManifest();
    const first = (await readStyling(page)).linked[0];
    const fareCss = manifest.get(FARE_SCREEN)?.css[0];
    if (first === undefined || fareCss === undefined)
      throw new Error("Nearby links no stylesheet, or Route and fare has none of its own");
    const problems = [
      [first, `Loaded twice: ${first}`],
      [`/${fareCss}`, `A stylesheet of a screen not shown is loaded: /${fareCss}`],
      ["/assets/planted-missing.css", "Linked but not loaded: /assets/planted-missing.css"],
    ] as const;
    for (const [index, [href]] of problems.entries()) {
      await plant(page, href);
      expect(
        stylesheetProblems(await readStyling(page), manifest, [NEARBY_SCREEN]).toSorted(),
      ).toEqual(
        problems
          .slice(0, index + 1)
          .map(([, problem]) => problem)
          .toSorted(),
      );
    }
  });
});
