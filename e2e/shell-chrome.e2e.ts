import type { Page } from "@playwright/test";

import { emulateMedia, expect, screenReady, test, triggerReady } from "./fixtures";
import { linksAreTabbable } from "./keyboard";
import { installMapsStub } from "./maps-stub";

/**
 * The shell's chrome: no header bar at any width. Below 768 px a brand chip and the "App controls" cluster sit over
 * the map; from 768 px the brand is on the sidebar's top row and the cluster floats top-right. The page reads
 * `navigator.onLine` through a getter this spec controls, because Playwright's `setOffline` differs between engines.
 */
async function open(
  page: Page,
  theme: "light" | "dark" = "light",
  path: "/" | "/line" = "/line",
): Promise<void> {
  await page.addInitScript((value) => {
    localStorage.setItem("msf:v1:theme", value);
    Reflect.set(window, "__connected", true);
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => Reflect.get(window, "__connected") !== false,
    });
  }, theme);
  await installMapsStub(page);
  // Line, not Nearby: on a phone Nearby floats its own card in the header's place and draws no sheet at rest.
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await triggerReady(page);
}

/** Reports the connection as lost or back and fires the matching window event, as a browser does. */
const connection = (page: Page, online: boolean): Promise<void> =>
  page.evaluate((value) => {
    Reflect.set(window, "__connected", value);
    window.dispatchEvent(new Event(value ? "online" : "offline"));
  }, online);

async function box(page: Page, selector: string) {
  const found = await page.locator(selector).boundingBox();
  if (found === null) throw new Error(`${selector} has no box`);
  return found;
}

const home = (page: Page) =>
  page.getByRole("banner").getByRole("link", { name: "Metro Station Finder, home" });
const controls = (page: Page) => page.getByRole("group", { name: "App controls" });
const theme = (page: Page) => controls(page).getByRole("button", { name: /^Theme: /u });
/** The palette trigger drawn at this width: a lazy chunk, so tests wait for it. */
const search = (page: Page) =>
  controls(page).getByRole("button", { name: "Search stations and actions" });

test.describe("below 768 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("The brand chip sits top-left and the controls cluster top-right, 52 px tall with 44 px buttons", async ({
    page,
  }) => {
    await open(page);
    const brand = await box(page, ".brand");
    const cluster = await box(page, ".ctl-cluster");
    expect(brand).toMatchObject({ x: 12, y: 10, height: 52 });
    expect(cluster.height).toBe(52);
    expect(cluster.y).toBe(10);
    expect(cluster.x + cluster.width).toBe(390 - 12);
    expect(await theme(page).boundingBox()).toMatchObject({ width: 44, height: 44 });
    await expect(search(page)).toBeVisible();
    await expect(controls(page).getByRole("button")).toHaveCount(2);
    expect(await search(page).boundingBox()).toMatchObject({ width: 44, height: 44 });
    expect((await box(page, ".ctl-cluster")).height).toBe(52);
    await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
      "Nearby",
      "Fare",
      "Line",
      "Settings",
    ]);
    await expect(page.locator(".app")).toHaveClass("app");
    // A phone shows only "Metro"; the link's name always holds the full name.
    await expect(home(page)).toHaveAttribute("href", "/");
    await expect(home(page).locator(".brand__name-a")).toBeVisible();
    await expect(home(page).locator(".brand__name-b")).toBeHidden();
    expect(Math.round((await box(page, "header svg.mark")).width)).toBe(24);
  });

  test("A drag down from peek stays at peek and releases to peek", async ({ page }) => {
    await open(page);
    const app = page.locator(".app");
    const grip = page.getByRole("button", { name: /^Resize panel/u });
    await grip.focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await expect(app).toHaveAttribute("data-snap", "peek");
    await expect.poll(async () => Math.round((await box(page, ".panel")).height)).toBe(262);
    const handle = await grip.boundingBox();
    if (handle === null) throw new Error("the grip has no box");
    const x = handle.x + handle.width / 2;
    const y = handle.y + handle.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 200, { steps: 6 });
    await expect(page.locator(".panel")).toHaveAttribute("data-dragging", "");
    expect(await app.evaluate((node) => node.style.getPropertyValue("--sheet-h"))).toBe("262px");
    await page.mouse.up();
    await expect(app).toHaveAttribute("data-snap", "peek");
    // Google's map element may write inline styles; ours never do.
    expect(
      await page.evaluate(
        () =>
          document.querySelectorAll(
            "[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]",
          ).length,
      ),
    ).toBe(0);
  });

  test("Offline, the chip shows after the brand chip in the header row and goes on reconnect", async ({
    page,
  }) => {
    await open(page);
    const chip = page.locator(".offline-chip");
    await expect(chip).toHaveCount(0);
    await connection(page, false);
    await expect(chip).toHaveText("Offline");
    await expect(chip.locator("svg")).toHaveAttribute("aria-hidden", "true");
    const brand = await box(page, ".brand");
    const placed = await box(page, ".offline-chip");
    expect(placed.x).toBeGreaterThan(brand.x + brand.width);
    expect(Math.round(placed.y + placed.height / 2)).toBe(Math.round(brand.y + brand.height / 2));
    await connection(page, true);
    await expect(chip).toHaveCount(0);
  });

  test("The offline chip passes axe in dark at 390 px", async ({ page }) => {
    await open(page, "dark");
    await connection(page, false);
    // The guard runs axe on the page this leaves open.
    await expect(page.locator(".offline-chip")).toBeVisible();
  });
});

test.describe("from 768 px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("There is no header bar: the brand is on the sidebar's top row and the cluster floats top-right", async ({
    page,
  }) => {
    await open(page);
    const header = await page.getByRole("banner").evaluate((node) => {
      const style = getComputedStyle(node);
      return { background: style.backgroundColor, shadow: style.boxShadow };
    });
    expect(header).toEqual({ background: "rgba(0, 0, 0, 0)", shadow: "none" });
    const panel = await box(page, ".panel");
    expect(panel).toMatchObject({ x: 12, y: 12, width: 400, height: 800 - 24 });
    const brand = await box(page, ".brand");
    expect(brand.height).toBe(44);
    expect(brand.x).toBeGreaterThan(panel.x);
    expect(brand.y).toBeGreaterThan(panel.y);
    expect(brand.x + brand.width).toBeLessThan(panel.x + panel.width);
    await expect(home(page).locator(".brand__name-b")).toBeVisible();
    await expect(page.getByRole("button", { name: /^Resize panel/u })).toBeHidden();
    const cluster = await box(page, ".ctl-cluster");
    expect(cluster).toMatchObject({ y: 12, height: 52 });
    expect(cluster.x + cluster.width).toBe(1280 - 12);
    // The section nav is under the brand row and the screen's content starts below the tabs.
    await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
      "Nearby",
      "Fare",
      "Line",
      "Settings",
    ]);
    const tabs = await box(page, ".tabs");
    expect(tabs.y).toBeGreaterThanOrEqual(brand.y + brand.height);
    const content = await box(page, ".panel__body");
    expect(content.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
  });

  test("Offline, the chip is right-aligned on the brand row, not a Tab stop, and only the offline notice speaks", async ({
    page,
  }) => {
    // The offline notice is Nearby's place search, so this runs there (desktop keeps the header on Nearby).
    await open(page, "light", "/");
    await connection(page, false);
    const chip = page.locator(".offline-chip");
    await expect(chip).toBeVisible();
    const placed = await box(page, ".offline-chip");
    const brand = await box(page, ".brand");
    const panel = await box(page, ".panel");
    expect(Math.round(placed.x + placed.width)).toBe(Math.round(panel.x + panel.width - 14));
    expect(Math.round(placed.y + placed.height / 2)).toBe(Math.round(brand.y + brand.height / 2));
    // The chip is no Tab stop: Home (where this browser Tabs to links), the palette trigger, then the theme button.
    await expect(search(page)).toBeVisible();
    if (await linksAreTabbable(page)) {
      // The skip link comes first.
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "Skip to content" })).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(home(page)).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(search(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(theme(page)).toBeFocused();
    // One announcement: the chip is in no live region; the offline notice fills its polite region once.
    expect(
      await chip.evaluate((node) => node.closest("output, [role], [aria-live]") === null),
    ).toBe(true);
    const spoken = await page.evaluate(() =>
      [...document.querySelectorAll("output, [role='status'], [role='alert'], [aria-live]")]
        .map((node) => node.textContent ?? "")
        .filter((text) => /offline/iu.test(text)),
    );
    expect(spoken).toEqual([
      "You’re offline. Stations and fares still work. Place search returns when you reconnect.",
    ]);
  });

  // Forced colours remove the glass edges, so the cluster and the chip get a border of a system colour.
  test("Under forced colours the cluster and the offline chip keep a visible border", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName === "webkit", "WebKit does not emulate forced colours");
    await emulateMedia(page, { forcedColors: "active" });
    await open(page);
    expect(await page.evaluate(() => matchMedia("(forced-colors: active)").matches)).toBe(true);
    await connection(page, false);
    await expect(page.locator(".offline-chip")).toBeVisible();
    for (const selector of [".ctl-cluster", ".offline-chip"]) {
      const border = await page.locator(selector).evaluate((node) => {
        const style = getComputedStyle(node);
        return { width: style.borderTopWidth, style: style.borderTopStyle };
      });
      expect(border, selector).toEqual({ width: "1px", style: "solid" });
    }
  });

  test("The offline chip passes axe in dark at 1280 px", async ({ page }) => {
    await open(page, "dark");
    await connection(page, false);
    // The guard runs axe on the page this leaves open.
    await expect(page.locator(".offline-chip")).toBeVisible();
  });
});

test("The first Tab stop is a skip link that moves focus into the content", async ({ page }) => {
  test.skip(!(await linksAreTabbable(page)), "this browser does not Tab to links by default");
  await installMapsStub(page);
  await page.goto("/fare");
  await screenReady(page);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#content")).toBeFocused();
  expect(new URL(page.url()).hash).toBe("");
  // The next Tab is the first control of the page's content, not the header's.
  await page.keyboard.press("Tab");
  expect(await page.evaluate(() => document.activeElement?.closest("main") !== null)).toBe(true);
});
