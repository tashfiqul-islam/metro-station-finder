import type { Locator, Page } from "@playwright/test";

import { emulateMedia, expect, mediaMatches, screenReady, test } from "./fixtures";
import { linksAreTabbable } from "./keyboard";
import { installMapsStub } from "./maps-stub";

/** The Line screen. Counts and names are read from the page itself, so these checks hold for any dataset. */
const heading = (page: Page): Locator =>
  page.getByRole("heading", { level: 1, name: "Line 6", exact: true });
const group = (page: Page): Locator => page.getByRole("group", { name: "Direction", exact: true });
const radio = (page: Page, name: string): Locator =>
  group(page).getByRole("radio", { name, exact: true });
/** A rider clicks the segment: the radio itself is visually hidden and takes no pointer. */
const choose = (page: Page, name: string) =>
  group(page)
    .locator("label")
    .filter({ has: page.getByRole("radio", { name, exact: true }) })
    .click();
const list = (page: Page): Locator => page.locator("ol.line-list");
const rows = (page: Page): Locator => list(page).getByRole("link");
const tab = (page: Page, name: string): Locator =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name, exact: true });
const path = (page: Page): string => {
  const url = new URL(page.url());
  return url.pathname + url.search;
};

async function open(page: Page): Promise<void> {
  await installMapsStub(page);
  await page.goto("/line");
  await screenReady(page);
  await expect(heading(page)).toBeVisible();
}

/** The head's own reading of the dataset: the station count and the two end names. */
async function head(page: Page): Promise<{ count: number; first: string; last: string }> {
  const unit = (await page.locator(".line-head .metric__unit").textContent()) ?? "";
  const span = (await page.locator(".line-head .metric__label").textContent()) ?? "";
  const count = Number(/^(\d+) stations$/u.exec(unit)?.[1]);
  const [first = "", last = ""] = span.split(" to ");
  expect(count).toBeGreaterThan(1);
  expect(first).not.toBe("");
  expect(last).not.toBe("");
  return { count, first, last };
}

/** Each row's station name, without its Terminus tag. */
const names = (page: Page): Promise<string[]> =>
  list(page)
    .locator(".line-row__name")
    .evaluateAll((nodes) => nodes.map((node) => node.firstChild?.textContent ?? ""));

/** Everything this origin holds in storage. */
const storage = (page: Page) =>
  page.evaluate(() =>
    JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]),
  );

test("Choosing a direction by click or arrow key reverses the rows, each keeps its stop, nothing is stored", async ({
  page,
}) => {
  await open(page);
  const { count, first, last } = await head(page);
  const before = await storage(page);
  await expect(radio(page, `Towards ${last}`)).toBeChecked();
  await choose(page, `Towards ${first}`);
  await expect(radio(page, `Towards ${first}`)).toBeChecked();
  await expect(list(page)).toHaveAttribute("aria-label", `Line 6 stations, towards ${first}`);
  await expect(list(page)).toHaveAttribute("data-dir", "north");
  await expect(rows(page).first()).toHaveAccessibleName(
    `${last} Terminus Stop ${count} of ${count}`,
  );
  expect((await names(page)).at(-1)).toBe(first);
  // The arrow keys move within the group and switch the direction back.
  await radio(page, `Towards ${first}`).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(radio(page, `Towards ${last}`)).toBeChecked();
  await expect(radio(page, `Towards ${last}`)).toBeFocused();
  await expect(rows(page).first()).toHaveAccessibleName(`${first} Terminus Stop 1 of ${count}`);
  await page.keyboard.press("ArrowRight");
  await expect(radio(page, `Towards ${first}`)).toBeChecked();
  await expect(list(page)).toHaveAttribute("aria-label", `Line 6 stations, towards ${first}`);
  expect(await storage(page)).toBe(before);
});

test("A row opens its Station detail in the page by click or Enter, with only the station id in the address", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => Reflect.set(window, "metroKept", true));
  const third = rows(page).nth(2);
  const href = (await third.getAttribute("href")) ?? "";
  const name = (await names(page))[2] ?? "";
  expect(href).toMatch(/^\/station\/[a-z0-9-]+$/u);
  await third.click();
  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeFocused();
  expect(path(page)).toBe(href);
  expect(new URL(page.url()).search).toBe("");
  expect(await page.evaluate(() => Reflect.get(window, "metroKept") === true)).toBe(true);

  // Back on Line (kept), Enter on a row does the same.
  await tab(page, "Line").click();
  await expect(heading(page)).toBeFocused();
  const fifth = rows(page).nth(4);
  const fifthHref = (await fifth.getAttribute("href")) ?? "";
  const fifthName = (await names(page))[4] ?? "";
  await fifth.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: fifthName, exact: true })).toBeFocused();
  expect(path(page)).toBe(fifthHref);
  expect(await page.evaluate(() => Reflect.get(window, "metroKept") === true)).toBe(true);
});

for (const { width, theme } of [
  { width: 390, theme: "light" },
  { width: 1280, theme: "dark" },
] as const) {
  test(`Tab reaches the direction and every row, all at least 44 px, at ${width} px in ${theme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
    await open(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const { count, last } = await head(page);
    // Line is pressed at once, while Nearby may still be loading: the last navigation's h1 must keep focus.
    await tab(page, "Nearby").click();
    await tab(page, "Line").click();
    await expect(heading(page)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(radio(page, `Towards ${last}`)).toBeFocused();
    expect(
      await page
        .locator(".line-dir .seg__opt:focus-within")
        .evaluate((node) => getComputedStyle(node).outlineStyle),
    ).toBe("solid");
    if (await linksAreTabbable(page)) {
      for (let index = 0; index < count; index += 1) {
        await page.keyboard.press("Tab");
        const row = rows(page).nth(index);
        await expect(row).toBeFocused();
        await expect(row).toBeInViewport();
        expect(await row.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
        expect(await row.evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
      }
      await page.keyboard.press("Tab");
      expect(await list(page).evaluate((node) => node.contains(document.activeElement))).toBe(
        false,
      );
      await page.keyboard.press("Shift+Tab");
      await expect(rows(page).last()).toBeFocused();
    }
    const sizes = await page
      .locator(".line-dir .seg__opt, ol.line-list .line-row")
      .evaluateAll((nodes) =>
        nodes.map((node) => {
          const { width: w, height: h } = node.getBoundingClientRect();
          return Math.min(w, h);
        }),
      );
    expect(sizes).toHaveLength(count + 2);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(44);
  });
}

test("Under reduced motion changing direction starts no visible motion", async ({ page }) => {
  // Before the visit: in Firefox the helper first opens another page to keep the emulation.
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  const { first } = await head(page);
  await choose(page, `Towards ${first}`);
  await expect(list(page)).toHaveAttribute("data-dir", "north");
  const longest = await page.evaluate(() =>
    Math.max(
      0,
      ...document
        .getAnimations()
        .map((animation) => Number(animation.effect?.getComputedTiming().duration ?? 0)),
    ),
  );
  expect(longest).toBeLessThanOrEqual(0.01);
});

test("Under forced colours the chosen direction keeps a visible mark", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit does not emulate forced colours");
  await emulateMedia(page, { forcedColors: "active" });
  await open(page);
  expect(await mediaMatches(page, "(forced-colors: active)")).toBe(true);
  const { first, last } = await head(page);
  await choose(page, `Towards ${first}`);
  const edge = (name: string) =>
    group(page)
      .locator(".seg__opt", { has: page.getByRole("radio", { name, exact: true }) })
      .evaluate((node) => {
        const style = getComputedStyle(node);
        return { width: style.borderTopWidth, colour: style.borderTopColor };
      });
  const chosen = await edge(`Towards ${first}`);
  const other = await edge(`Towards ${last}`);
  expect(chosen.width).toBe("2px");
  expect(chosen.colour).not.toBe(other.colour);
});
