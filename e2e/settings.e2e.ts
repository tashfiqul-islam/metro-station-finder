import type { Page } from "@playwright/test";

import { axeBuilder, emulateMedia, expect, mediaMatches, screenReady, test } from "./fixtures";
import { installMapsStub, searchForPlace } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/**
 * planning#193: the Settings screen in the real build. Theme (System, Light, Dark) stays in step with the header
 * theme button on the same page; Walking pace (Normal, Slower) is saved as `msf:v1:pace` and changes the walking
 * time Nearby already shows, in place, with no new Maps request (the stub counts every one). Synthetic places only.
 */
/** planning#354: the walking route's output carries Google's required warning after the estimate. */
const WALK_WARNING = "Walking routes are in beta and can miss clear sidewalks or paths.";
const toggle = (page: Page) => page.getByRole("button", { name: /^Theme: /u });
const tab = (page: Page, name: string) =>
  page.getByRole("navigation").getByRole("link", { name, exact: true });
const group = (page: Page, name: string) => page.getByRole("group", { name, exact: true });
const option = (page: Page, groupName: string, name: string) =>
  group(page, groupName).getByRole("radio", { name, exact: true });
/** A rider clicks the card or the segment: the radio itself is visually hidden and takes no pointer. */
const choose = (page: Page, groupName: string, name: string) =>
  group(page, groupName)
    .locator("label")
    .filter({ has: page.getByRole("radio", { name, exact: true }) })
    .click();
const settingsHeading = (page: Page) =>
  page.getByRole("heading", { level: 1, name: "Settings", exact: true });

async function open(page: Page, path = "/"): Promise<MapsStub> {
  const stub = await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  return stub;
}

/** Wait for any header reveal to end (`html.vt-theme` is removed when its View Transition finishes). */
async function settled(page: Page): Promise<void> {
  await expect(page.locator("html")).not.toHaveClass(/(^|\s)vt-theme(\s|$)/u);
}

test("planning#193 AC1 choosing Dark applies it at once and renames the header button, with no reload", async ({
  page,
}) => {
  await open(page, "/settings");
  await page.evaluate(() => Reflect.set(window, "metroKept", true));
  await expect(settingsHeading(page)).toBeVisible();
  await expect(page).toHaveTitle("Settings · Metro Station Finder");
  await expect(option(page, "Theme", "System")).toBeChecked();
  await choose(page, "Theme", "Dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(await page.evaluate(() => localStorage.getItem("msf:v1:theme"))).toBe("dark");
  await expect(toggle(page)).toHaveAccessibleName("Theme: Dark. Switch to System");
  // Every theme-color tag takes the dark scheme's own colour.
  const tags = await page.locator('meta[name="theme-color"]').evaluateAll((nodes) =>
    nodes.map((node) => ({
      content: node.getAttribute("content"),
      scheme: node.getAttribute("data-scheme"),
      system: node.getAttribute("data-system"),
    })),
  );
  const dark = tags.find((tag) => tag.scheme === "dark")?.system;
  expect(dark).toMatch(/^#[0-9A-Fa-f]{6}$/u);
  expect(tags.map((tag) => tag.content)).toEqual(tags.map(() => dark));
  // No reveal from Settings: the circle belongs to the header button.
  await expect(page.locator("html")).not.toHaveClass(/(^|\s)vt-theme(\s|$)/u);
  expect(await page.evaluate(() => Reflect.get(window, "metroKept") === true)).toBe(true);
});

test("planning#193 AC2 a header press while Settings is kept hidden shows on its radio group when it returns", async ({
  page,
}) => {
  await open(page, "/settings");
  await expect(option(page, "Theme", "System")).toBeChecked();
  // planning#355: Line keeps the header's theme button at every width (Nearby on a phone does not draw it).
  await tab(page, "Line").click();
  await expect(page.getByRole("heading", { level: 1, name: "Line 6" })).toBeVisible();
  await toggle(page).click();
  await expect(toggle(page)).toHaveAccessibleName("Theme: Light. Switch to Dark");
  await settled(page);
  await tab(page, "Settings").click();
  await expect(settingsHeading(page)).toBeFocused();
  await expect(option(page, "Theme", "Light")).toBeChecked();
  // And while Settings is shown, the header button and the group stay together.
  await toggle(page).click();
  await expect(option(page, "Theme", "Dark")).toBeChecked();
  await settled(page);
});

test("planning#193 AC3 Normal by default; Slower is saved, survives a reload, and a stray value reads as Normal", async ({
  page,
}) => {
  await open(page, "/settings");
  await expect(option(page, "Walking pace", "Normal")).toBeChecked();
  await expect(group(page, "Walking pace")).toHaveAccessibleDescription(
    "Slower adds about 60% to walking times.",
  );
  await choose(page, "Walking pace", "Slower");
  expect(await page.evaluate(() => localStorage.getItem("msf:v1:pace"))).toBe("slower");
  await page.reload();
  await screenReady(page);
  await expect(option(page, "Walking pace", "Slower")).toBeChecked();
  await page.evaluate(() => localStorage.setItem("msf:v1:pace", "brisk"));
  await page.reload();
  await screenReady(page);
  await expect(option(page, "Walking pace", "Normal")).toBeChecked();
});

test("planning#193 AC4 Slower turns a 15 minute walk into 24 minutes on the kept Nearby result, with no new Maps request", async ({
  page,
}) => {
  const stub = await open(page);
  await searchForPlace(page, "motijheel");
  // planning#355: the directions sheet's summary.
  const walk = page.locator(".dir-summary output");
  await expect(walk).toHaveText(`15 min walk · about 1.2 km · est. ${WALK_WARNING}`);
  await expect.poll(async () => (await stub.calls()).routesAnswered).toBe(1);
  const before = await stub.calls();

  await tab(page, "Settings").click();
  await choose(page, "Walking pace", "Slower");
  await tab(page, "Nearby").click();
  await expect(walk).toHaveText(`24 min walk · about 1.2 km · est. ${WALK_WARNING}`);
  await tab(page, "Settings").click();
  await choose(page, "Walking pace", "Normal");
  await tab(page, "Nearby").click();
  await expect(walk).toHaveText(`15 min walk · about 1.2 km · est. ${WALK_WARNING}`);

  const after = await stub.calls();
  expect(after.routes).toHaveLength(1);
  expect(after.fetchFields).toEqual(before.fetchFields);
  expect(after.autocomplete).toEqual(before.autocomplete);
  expect(after.scriptUrls).toEqual(before.scriptUrls);
  expect(stub.blocked).toEqual([]);
});

test("planning#193 AC6 the footnote shows the fare source from the dataset, then the About line", async ({
  page,
}) => {
  await open(page, "/settings");
  const notes = page.locator(".settings .footnote");
  await expect(notes).toHaveText([
    "Fares as of: DTCA notice dated 8 September 2022; last checked 5 November 2026.",
    "Station positions and the fare table are bundled with the app. Routes, place search and the base map come from Google.",
  ]);
});

test("planning#193 AC7 Tab reaches the theme group, then the pace group, each with a visible ring; arrows change the choice", async ({
  page,
}) => {
  await open(page, "/settings");
  // Arrival by a link puts focus on the h1; Tab from there enters each radio group once, at its checked radio.
  await tab(page, "Nearby").click();
  await tab(page, "Settings").click();
  await expect(settingsHeading(page)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(option(page, "Theme", "System")).toBeFocused();
  const ring = (selector: string) =>
    page.locator(selector).evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(await ring(".theme-card:focus-within")).toBe("solid");
  await page.keyboard.press("ArrowRight");
  await expect(option(page, "Theme", "Light")).toBeFocused();
  await expect(option(page, "Theme", "Light")).toBeChecked();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.keyboard.press("Tab");
  await expect(option(page, "Walking pace", "Normal")).toBeFocused();
  expect(await ring(".seg__opt:focus-within")).toBe("solid");
  await page.keyboard.press("ArrowRight");
  await expect(option(page, "Walking pace", "Slower")).toBeChecked();
  await page.keyboard.press("Shift+Tab");
  await expect(option(page, "Theme", "Light")).toBeFocused();
});

for (const width of [390, 1280] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`planning#193 AC7 axe passes at ${String(width)} px in ${theme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
      await open(page, "/settings");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(group(page, "Walking pace")).toBeVisible();
      const results = await axeBuilder(page).analyze();
      expect(results.violations.map((violation) => violation.id)).toEqual([]);
    });
  }
}

test("planning#193 AC7 reduced motion: choosing a theme or a pace in Settings starts no visible motion", async ({
  page,
}) => {
  // Before the visit: in Firefox the helper first opens /robots.txt to keep the emulation (fixtures.ts), so
  // called after the visit it left the page on that file.
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page, "/settings");
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  await choose(page, "Theme", "Dark");
  await choose(page, "Walking pace", "Slower");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).not.toHaveClass(/(^|\s)vt-theme(\s|$)/u);
  // Under reduced motion base.css turns transitions off and cuts animations to 0.01 ms: none is visible motion.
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

test("planning#193 AC7 forced colours: the chosen theme card and pace keep a visible mark and axe passes", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit does not emulate forced colours");
  // Before the visit: in Firefox the helper first opens /robots.txt to keep the emulation (fixtures.ts), so
  // called after the visit it left the page on that file.
  await emulateMedia(page, { forcedColors: "active" });
  await open(page, "/settings");
  expect(await mediaMatches(page, "(forced-colors: active)")).toBe(true);
  await choose(page, "Walking pace", "Slower");
  // The checked theme card's ring is a border, which forced colours keep (a box-shadow they drop).
  const ringWidth = await page
    .locator(".theme-card:has(:checked) .theme-card__radio")
    .evaluate((node) => getComputedStyle(node).borderTopWidth);
  expect(ringWidth).toBe("5px");
  // The chosen pace has a Highlight border; the other's border is Canvas, the colour behind it.
  const edge = (name: string) =>
    page
      .locator(".seg__opt", { has: page.getByRole("radio", { name, exact: true }) })
      .evaluate((node) => {
        const style = getComputedStyle(node);
        return { width: style.borderTopWidth, colour: style.borderTopColor };
      });
  const chosen = await edge("Slower");
  const other = await edge("Normal");
  expect(chosen.width).toBe("2px");
  expect(chosen.colour).not.toBe(other.colour);
  const results = await axeBuilder(page).analyze();
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
});
