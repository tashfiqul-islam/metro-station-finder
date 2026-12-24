import type { Page } from "@playwright/test";

import { expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";
import { NEARBY_SCREEN, builtManifest, readStyling, stylesheetProblems } from "./stylesheets";

/**
 * planning#207: the stylesheet rules that replace the exact counts (`e2e/stylesheets.ts`) hold on each screen as it is
 * shown, and fail when a stylesheet is planted twice or a screen's own stylesheet is planted on another screen.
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

test("planning#207 each screen loads its own stylesheets only when it is shown", async ({
  page,
}) => {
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

test("planning#254 the Nearby screen is styled in the commit that draws it while another chunk's stylesheet still loads", async ({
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
  // The order that drew the field unstyled on WebKit, made certain: the map layer's stylesheet (requested with the
  // shell) is still loading when the screen's own stylesheet loads. WebKit applies no newly loaded sheet while
  // another is loading. The map's sheet is held until the screen shows or 2 s pass; the screen's waits for the map's
  // request. planning#300: the screen's own sheet (`Nearby-*.css`), as every route's page already links the shared
  // ones, so Nearby's import fetches no shared sheet.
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
  // planning#244 (ADR-0037): `/` arrives prerendered, its stylesheets block the first paint and React draws no Nearby
  // commit there. React draws Nearby when a rider goes to it from another screen, so the journey starts on Line, whose
  // page links none of Nearby's own stylesheets, and goes to Nearby with the map's stylesheet still held.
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

test("planning#268 a deferred shell part (the section nav) is styled in the commit that draws it while another chunk's stylesheet still loads", async ({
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
  // The order that drew a shell part unstyled on WebKit, made certain: the map layer's stylesheet is still loading
  // when the nav's stylesheet loads, and WebKit applies no newly loaded sheet while another is loading. The map's
  // sheet is held until the nav shows or 2 s pass; the nav's waits for the map's request.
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

test("planning#207 a stylesheet loaded twice fails the rules", async ({ page }) => {
  await openNearby(page);
  const before = await readStyling(page);
  const first = before.linked[0];
  if (first === undefined) throw new Error("The page links no stylesheet");
  await plant(page, first);
  expect(stylesheetProblems(await readStyling(page), builtManifest(), [NEARBY_SCREEN])).toEqual([
    `Loaded twice: ${first}`,
  ]);
});

test("planning#207 another screen's own stylesheet on Nearby fails the rules", async ({ page }) => {
  await openNearby(page);
  const manifest = builtManifest();
  const fareCss = manifest.get(FARE_SCREEN)?.css[0];
  if (fareCss === undefined) throw new Error("Route and fare has no stylesheet of its own");
  await plant(page, `/${fareCss}`);
  expect(stylesheetProblems(await readStyling(page), manifest, [NEARBY_SCREEN])).toEqual([
    `A stylesheet of a screen not shown is loaded: /${fareCss}`,
  ]);
});

test.describe("a planted stylesheet that does not exist", () => {
  // The planted file is a 404; the browser reports the failed request, or refuses its MIME type, on the console.
  test.use({ allowedConsoleError: /404|planted-missing\.css/u });

  test("planning#207 a linked stylesheet that never loaded fails the rules", async ({ page }) => {
    await openNearby(page);
    await plant(page, "/assets/planted-missing.css");
    expect(stylesheetProblems(await readStyling(page), builtManifest(), [NEARBY_SCREEN])).toEqual([
      "Linked but not loaded: /assets/planted-missing.css",
    ]);
  });
});
