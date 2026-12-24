import type { Page } from "@playwright/test";

import { animationsSettled, emulateMedia, expect, screenReady, test } from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable, shellStops } from "./keyboard";
import { installMapsStub } from "./maps-stub";

/**
 * The Terms and privacy screen, in the panel over the map. Google Maps Platform Terms §3.2.2(a)(i) requires the Google
 * Maps notice with both documents linked.
 */
const heading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Terms and privacy", exact: true });
const link = (page: Page, name: string) =>
  page.getByRole("main").getByRole("link", { name, exact: true });

async function open(page: Page, path: string): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
}

test("Settings links the Terms and privacy page, which takes focus on its heading", async ({
  page,
}) => {
  await open(page, "/settings");
  await link(page, "Terms and privacy").click();
  await expect(page).toHaveURL(/\/terms$/u);
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveTitle("Terms and privacy · Metro Station Finder");
});

test("The page links both Google documents and the issue tracker, and passes axe in dark", async ({
  page,
}) => {
  await emulateMedia(page, { colorScheme: "dark" });
  await open(page, "/terms");
  await expect(heading(page)).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    "This app includes Google Maps features and content. Your use of Google Maps features and content is subject to the Google Maps End User Additional Terms of Service and the Google Privacy Policy.",
  );
  for (const [name, href] of [
    [
      "Google Maps End User Additional Terms of Service",
      "https://maps.google.com/help/terms_maps/",
    ],
    ["Google Privacy Policy", "https://policies.google.com/privacy"],
    ["GitHub", "https://github.com/tashfiqul-islam/metro-station-finder/issues"],
  ] as const)
    await expect(link(page, name)).toHaveAttribute("href", href);
});

test("A section's Details opens its detail in place; the Google Maps notice and the map data attribution need no disclosure", async ({
  page,
}) => {
  await open(page, "/terms");
  const main = page.getByRole("main");
  for (const name of [
    "Google Maps End User Additional Terms of Service",
    "Google Privacy Policy",
    "OpenStreetMap contributors",
  ]) {
    await link(page, name).scrollIntoViewIfNeeded();
    await expect(link(page, name)).toBeVisible();
  }
  await expect(main.locator("details a")).toHaveCount(0);
  const fares = main.getByRole("region", { name: "Fares and stations" });
  await expect(
    fares.getByText("The notice at the station is the final word.", { exact: false }),
  ).toBeVisible();
  const detail = fares.getByText("From the DTCA fare notice dated", { exact: false });
  await expect(detail).toBeHidden();
  await fares.locator("summary").click();
  await expect(detail).toBeVisible();
  await expect(heading(page)).toBeAttached();
});

test("The screen sits in the panel over the map, its Back and title in view at every size and at peek", async ({
  page,
}) => {
  await open(page, "/terms");
  const inView = async () => {
    await animationsSettled(page);
    await expect(page.getByRole("main").getByRole("link", { name: "Back" })).toBeInViewport();
    await expect(heading(page)).toBeInViewport();
  };
  for (const [width, height] of [
    [1280, 800],
    [360, 740],
    [390, 844],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(page.locator(".app")).not.toHaveAttribute("data-layout", /./u);
    await expect(page.locator(".app__map")).toBeVisible();
    if (width < 768) await expect(page.locator(".panel__handle")).toBeVisible();
    await inView();
  }
  await page.getByRole("button", { name: "Make panel smaller" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await inView();
});

for (const width of [390, 1280])
  test(`At ${width} px Tab reaches every control of the screen with a visible focus ring`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page, "/terms");
    // Six Details disclosures; Back, OpenStreetMap, the two Google documents and GitHub are links.
    const links = await linksAreTabbable(page);
    await expectTabReachesEveryControl(page, {
      expected: (await shellStops(page)) + 6 + (links ? 5 : 0),
    });
  });
