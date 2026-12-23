import type { Page } from "@playwright/test";

import { axeBuilder, emulateMedia, expect, screenReady, test, triggerReady } from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";
import { installMapsStub } from "./maps-stub";

/**
 * planning#356, planning#368: the Terms and privacy screen in the real build, in the panel over the map. It carries
 * the Google Maps notice of Google Maps Platform Terms §3.2.2(a)(i) with both documents linked, is reached from
 * Settings, and is in the sitemap. The prerendered page, its title and its offline copy are covered in
 * `route-pages.e2e.ts` and `offline-shell.e2e.ts`.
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

test("planning#356 Settings links the Terms and privacy page, which takes focus on its heading", async ({
  page,
}) => {
  await open(page, "/settings");
  await link(page, "Terms and privacy").click();
  await expect(page).toHaveURL(/\/terms$/u);
  await expect(heading(page)).toBeFocused();
  await expect(page).toHaveTitle("Terms and privacy · Metro Station Finder");
});

for (const scheme of ["light", "dark"] as const)
  test(`planning#356 the page links both Google documents and the issue tracker, and passes axe, ${scheme}`, async ({
    page,
  }) => {
    await emulateMedia(page, { colorScheme: scheme });
    await open(page, "/terms");
    await expect(heading(page)).toBeVisible();
    await expect(page.getByRole("main")).toContainText(
      "This app includes Google Maps features and content. Your use of Google Maps features and content is subject to the Google Maps End User Additional Terms of Service and the Google Privacy Policy.",
    );
    await expect(link(page, "Google Maps End User Additional Terms of Service")).toHaveAttribute(
      "href",
      "https://maps.google.com/help/terms_maps/",
    );
    await expect(link(page, "Google Privacy Policy")).toHaveAttribute(
      "href",
      "https://policies.google.com/privacy",
    );
    await expect(link(page, "GitHub")).toHaveAttribute(
      "href",
      "https://github.com/tashfiqul-islam/metro-station-finder/issues",
    );
    expect((await axeBuilder(page).analyze()).violations).toEqual([]);
  });

test("planning#368 a section's Details opens its detail in place; the Google Maps notice and the map data attribution need no disclosure", async ({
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

for (const [width, height] of [
  [390, 844],
  [360, 740],
  [1280, 800],
] as const)
  test(`planning#368 at ${width}x${height} the screen sits in the panel over the map, its Back and title shown`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await open(page, "/terms");
    await expect(page.locator(".app")).not.toHaveAttribute("data-layout", /./u);
    await expect(page.locator(".app__map")).toBeVisible();
    if (width < 768) await expect(page.locator(".panel__handle")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Back" })).toBeInViewport();
    await expect(heading(page)).toBeInViewport();
  });

test("planning#368 at the phone's peek height the screen's Back and title stay in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/terms");
  await page.getByRole("button", { name: "Make panel smaller" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await expect(page.getByRole("main").getByRole("link", { name: "Back" })).toBeInViewport();
  await expect(heading(page)).toBeInViewport();
});

/** The shell's own stops, as in `station.e2e.ts`. */
async function shellStops(page: Page): Promise<number> {
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  await triggerReady(page);
  await expect(page.getByRole("button", { name: "Search stations and actions" })).toBeVisible();
  // The skip link and the Home link, then the tabs, where this browser Tabs to links.
  const links = (await linksAreTabbable(page)) ? 2 + (await tabs.count()) : 0;
  const narrow = (await page.evaluate(() => window.innerWidth)) < 768;
  return links + 2 + (narrow ? 3 : 0) + 4;
}

for (const width of [390, 1280])
  test(`planning#368 at ${width} px Tab reaches every control of the screen with a visible focus ring`, async ({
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

test("planning#356 the sitemap lists the Terms and privacy page", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/terms<\/loc>/u);
});
