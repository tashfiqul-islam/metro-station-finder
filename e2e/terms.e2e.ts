import type { Page } from "@playwright/test";

import { axeBuilder, emulateMedia, expect, screenReady, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

/**
 * planning#356: the Terms and privacy page in the real build. It carries the Google Maps notice of Google Maps
 * Platform Terms §3.2.2(a)(i) with both documents linked, is reached from Settings, and is in the sitemap. The
 * prerendered page, its title and its offline copy are covered in `route-pages.e2e.ts` and `offline-shell.e2e.ts`.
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

test("planning#356 a jump link scrolls its numbered section into view and stays on the page", async ({
  page,
}) => {
  await open(page, "/terms");
  // One of the two jump navs shows: the rail on a wide screen, the collapsed list (opened here) on a phone.
  const nav = page.getByRole("navigation", { name: "On this page" });
  await expect(nav).toHaveCount(1);
  const summary = nav.locator("summary");
  if (await summary.isVisible()) await summary.click();
  await expect(nav.getByRole("link")).toHaveCount(9);
  await nav.getByRole("link", { name: "Fares and stations" }).click();
  await expect(page).toHaveURL(/\/terms#terms-data$/u);
  await expect(
    page.getByRole("heading", { level: 2, name: "Fares and stations" }),
  ).toBeInViewport();
  await expect(heading(page)).toBeAttached();
});

for (const width of [390, 1280])
  test(`planning#356 at ${width} px the page fills the screen: no map, no sheet handle`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "/terms");
    await expect(page.locator(".app")).toHaveAttribute("data-layout", "page");
    await expect(page.locator(".app__map")).toBeHidden();
    await expect(page.locator(".panel__handle")).toBeHidden();
    const box = await page.locator("main").boundingBox();
    expect(box?.width).toBeGreaterThanOrEqual(width - 1);
  });

test("planning#356 a full sheet kept from Nearby never shows the map or its controls under the page, on desktop", async ({
  page,
}) => {
  // A full sheet is set on a phone (on Line, which has the usual sheet), and the shell keeps it across routes and
  // widths (planning#355: typing in Nearby's search no longer moves the sheet).
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, "/line");
  await page.getByRole("button", { name: "Make panel larger" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: "Settings" })
    .click();
  await page
    .getByRole("main")
    .getByRole("link", { name: "Terms and privacy", exact: true })
    .click();
  await expect(heading(page)).toBeFocused();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
  await expect(page.locator(".app__map-frame")).toBeHidden();
  // Tab through every stop of the page and back to the start: none is inside the map.
  for (let stop = 0; stop < 40; stop += 1) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.closest(".app__map") !== null)).toBe(
      false,
    );
  }
});

test("planning#356 the sitemap lists the Terms and privacy page", async ({ request }) => {
  const sitemap = await (await request.get("/sitemap.xml")).text();
  expect(sitemap).toMatch(/<loc>https?:\/\/[^<]+\/terms<\/loc>/u);
});
