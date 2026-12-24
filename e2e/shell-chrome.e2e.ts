import type { Page } from "@playwright/test";

import { axeBuilder, emulateMedia, expect, screenReady, test, triggerReady } from "./fixtures";
import { linksAreTabbable } from "./keyboard";
import { installMapsStub } from "./maps-stub";

/**
 * planning#160: the revision 10 shell chrome in the real build. No header bar at any width: a brand chip and the
 * "App controls" cluster over the map below 768 px; from 768 px the brand on the sidebar's top row and the cluster
 * floating top-right. Two routes have a tab since planning#193 (Nearby, Settings), so the section nav is drawn with
 * two tabs; the one-route state without a nav is unit-tested (AppRoutes.table.test.tsx). The offline
 * chip follows `navigator.onLine`, which the page reads through a getter this spec controls, so every browser sees
 * the same events (Playwright's `setOffline` differs between engines).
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
  // planning#355: the shell's chrome is measured on Line; Nearby floats its own card in the header's place on a phone
  // and draws no sheet at rest (directions.e2e.ts).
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
/** The palette trigger drawn at this width (planning#195): a lazy chunk, so tests wait for it. */
const search = (page: Page) =>
  controls(page).getByRole("button", { name: "Search stations and actions" });

test.describe("below 768 px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  // handoff.md "Breakpoints and layout": "Below 768px: full-bleed map, a brand chip top-left, the controls
  // cluster top-right, a bottom sheet (`.panel`) and a bottom tab bar (`.tabs`)." Target size: "the brand chip
  // and the controls cluster are 52px tall with 44px buttons inside".
  test("planning#160 the brand chip sits top-left and the controls cluster top-right, 52 px tall, with a 44 px theme button", async ({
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
    // planning#195: the palette trigger is the search icon button before the theme button, also 44 px.
    await expect(search(page)).toBeVisible();
    await expect(controls(page).getByRole("button")).toHaveCount(2);
    expect(await search(page).boundingBox()).toMatchObject({ width: 44, height: 44 });
    expect((await box(page, ".ctl-cluster")).height).toBe(52);
    // planning#193: the tabs (Nearby, Route and fare since planning#190, Line since planning#192, Settings) make the
    // section nav; the shell is no longer plain.
    await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
      "Nearby",
      "Fare",
      "Line",
      "Settings",
    ]);
    await expect(page.locator(".app")).toHaveClass("app");
    await expect(home(page).locator(".brand__name-b")).toBeHidden();
  });

  // interactions.md "Bottom sheet": "clamped between peek (262px) and full [...] The sheet cannot be dragged
  // below peek."
  test("planning#160 a drag down from peek stays at peek and releases to peek", async ({
    page,
  }) => {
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
    // planning#353: Google's map element writes inline styles (the stub's too); ours never do.
    expect(
      await page.evaluate(
        () =>
          document.querySelectorAll(
            "[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]",
          ).length,
      ),
    ).toBe(0);
  });

  // handoff.md "Offline chip (rev 3)": "Phone: in the header row, directly after the brand chip."
  test("planning#160 offline, the chip shows after the brand chip in the header row and goes on reconnect", async ({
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

  test("planning#160 axe passes at 390 px in dark with the offline chip shown", async ({
    page,
  }) => {
    await open(page, "dark");
    await connection(page, false);
    await expect(page.locator(".offline-chip")).toBeVisible();
    const results = await axeBuilder(page).analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });
});

test.describe("from 768 px", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  // handoff.md "Breakpoints and layout": "768px and up (rev 2): there is no header bar. The sidebar panel [...]
  // runs the full height and carries the brand at its top, then the tabs. The controls cluster [...] floats
  // top-right over the map".
  test("planning#160 there is no header bar: the brand is on the sidebar's top row and the cluster floats top-right", async ({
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
    const cluster = await box(page, ".ctl-cluster");
    expect(cluster).toMatchObject({ y: 12, height: 52 });
    expect(cluster.x + cluster.width).toBe(1280 - 12);
    // planning#193: the section nav is drawn under the brand row, and the screen's content starts below the tabs,
    // so nothing is drawn under the brand or the tabs (the scroller itself spans the panel and fades under them).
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

  // handoff.md "Offline chip (rev 3)": "Desktop: on the brand row at the top of the sidebar, right-aligned. It is a
  // status, not a control, and is announced once through the polite live region together with the offline notice."
  test("planning#160 offline, the chip is right-aligned on the brand row, not a Tab stop, and only the offline notice speaks", async ({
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
    // Focus order: Home, the palette trigger (planning#195), then the theme button; the chip is skipped. A browser that does not Tab to
    // links (WebKit on macOS and Windows: Safari's "Press Tab to highlight each item" is off) starts at the theme
    // button, so the Home stop is asserted only where links are tabbable, as in the other specs.
    await expect(search(page)).toBeVisible();
    if (await linksAreTabbable(page)) {
      // The skip link comes first (planning#348 m10).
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

  // planning#160 review: under forced colours the glass edges are gone, so the cluster and the chip get a
  // system-colour border (base.css), like the other controls.
  test("planning#160 forced colours: the cluster and the offline chip keep a visible border and axe passes", async ({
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
    const results = await axeBuilder(page).analyze();
    expect(results.violations.map((violation) => violation.id)).toEqual([]);
  });

  for (const scheme of ["light", "dark"] as const) {
    test(`planning#160 axe passes at 1280 px in ${scheme} with the offline chip shown`, async ({
      page,
    }) => {
      await open(page, scheme);
      await connection(page, false);
      await expect(page.locator(".offline-chip")).toBeVisible();
      const results = await axeBuilder(page).analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
    });
  }
});

test("planning#348 m10 the first Tab stop is a skip link that moves focus into the content", async ({
  page,
}) => {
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
