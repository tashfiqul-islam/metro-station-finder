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
