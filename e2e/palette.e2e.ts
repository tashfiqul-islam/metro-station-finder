import type { Page } from "@playwright/test";

import { chromiumOptionTree, optionContexts } from "./ax-tree";
import {
  axeBuilder,
  emulateMedia,
  expect,
  mediaMatches,
  screenReady,
  test,
  triggerReady,
} from "./fixtures";
import { installMapsStub, searchForPlace } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/** The command palette. "Use my location" from it must ask for no position and make no Google request. */
const NAME = "Search stations and actions";
const dialog = (page: Page) => page.getByRole("dialog", { name: NAME });
const input = (page: Page) => dialog(page).getByRole("combobox", { name: NAME });
const option = (page: Page, name: string) =>
  dialog(page).getByRole("option", { name: new RegExp(`^${name}`, "u") });
const active = (page: Page) => dialog(page).locator('[role="option"][aria-selected="true"]');
/** The trigger drawn at this width: a wide one from 1180 px, an icon button below. */
const trigger = (page: Page) =>
  page.getByRole("group", { name: "App controls" }).getByRole("button", { name: NAME });

/** Counts geolocation requests from the first script on. */
async function countGeolocation(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const calls = { count: 0 };
    Reflect.set(window, "__geolocationCalls", calls);
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition() {
          calls.count += 1;
        },
        watchPosition() {
          calls.count += 1;
          return 0;
        },
        clearWatch() {
          return null;
        },
      },
      configurable: true,
    });
  });
  return () =>
    page.evaluate(() => {
      const calls: unknown = Reflect.get(window, "__geolocationCalls");
      return typeof calls === "object" && calls !== null && "count" in calls
        ? Number(calls.count)
        : -1;
    });
}

async function open(page: Page, path = "/line"): Promise<MapsStub> {
  const stub = await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  // The trigger is a lazy chunk with no loading state, so wait for it before checking it.
  await triggerReady(page);
  // Nearby on a phone draws no header controls; the shortcut still opens the palette there.
  if (await page.locator(".ctl-cluster").isVisible()) await expect(trigger(page)).toBeVisible();
  return stub;
}

/** Ctrl+K, as a rider presses it. */
const shortcut = (page: Page) => page.keyboard.press("Control+k");

async function expectOpen(page: Page): Promise<void> {
  // The palette is a lazy chunk with no loading state.
  await dialog(page).waitFor();
  await expect(dialog(page)).toBeVisible();
  await expect(input(page)).toBeFocused();
}

test("Ctrl+K opens the palette over an inert page, and Ctrl+K closes it with focus back", async ({
  page,
}) => {
  await open(page);
  const theme = page.getByRole("button", { name: /^Theme: /u });
  await theme.focus();
  await shortcut(page);
  await expectOpen(page);
  await expect(dialog(page)).toHaveAttribute("aria-modal", "true");
  await expect(page.locator("#root")).toHaveAttribute("inert", "");
  // Tab and Shift+Tab stay out of the inert page: focus is in the dialog or has left the document.
  for (const key of ["Tab", "Tab", "Shift+Tab", "Shift+Tab", "Shift+Tab"]) {
    await page.keyboard.press(key);
    const inPage = await page.evaluate(
      () => (document.activeElement?.closest("#root") ?? null) !== null,
    );
    expect(inPage, key).toBe(false);
  }
  await input(page).focus();
  await shortcut(page);
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator("#root")).not.toHaveAttribute("inert");
  await expect(theme).toBeFocused();
});

test("After a Tab out of the input, or a click on the footer, Escape still closes the palette", async ({
  page,
}) => {
  await open(page);
  const theme = page.getByRole("button", { name: /^Theme: /u });
  await theme.focus();
  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.press("Tab");
  await expect(input(page)).not.toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(theme).toBeFocused();

  // A click on the footer leaves focus in the input.
  await shortcut(page);
  await expectOpen(page);
  await dialog(page).locator(".palette__foot").click();
  await expect(input(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(theme).toBeFocused();
});

test("Ctrl+K before the launcher's chunk arrives does nothing, and opens the palette once it is in", async ({
  page,
}) => {
  await installMapsStub(page);
  const gate = Promise.withResolvers<void>();
  let parked = false;
  await page.route(/\/assets\/PaletteLauncher-[^/]+\.js$/u, async (route) => {
    parked = true;
    await gate.promise;
    await route.continue();
  });
  try {
    // Not "load": Firefox holds the load event for the parked chunk's import.
    await page.goto("/line", { waitUntil: "domcontentloaded" });
    await screenReady(page);
    await expect.poll(() => parked).toBe(true);
    const theme = page.getByRole("button", { name: /^Theme: /u });
    await theme.focus();
    await shortcut(page);
    await expect(dialog(page)).toHaveCount(0);
    await expect(trigger(page)).toHaveCount(0);
    await expect(theme).toBeFocused();
    gate.resolve();
    await triggerReady(page);
    await shortcut(page);
    await expectOpen(page);
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toBeHidden();
    await expect(theme).toBeFocused();
  } finally {
    // Release the request even after a failed assertion, so that failure is reported and not a teardown stall.
    gate.resolve();
  }
});

test("Keys typed while the palette's chunk loads reach its input, and Enter waits for it", async ({
  page,
}) => {
  await open(page);
  const gate = Promise.withResolvers<void>();
  let parked = false;
  await page.route(/\/assets\/CommandPalette-[^/]+\.js$/u, async (route) => {
    parked = true;
    await gate.promise;
    await route.continue();
  });
  try {
    const theme = page.getByRole("button", { name: /^Theme: /u });
    await theme.focus();
    const label = await theme.getAttribute("aria-label");
    await shortcut(page);
    await expect.poll(() => parked).toBe(true);
    // Typed at once, a slip corrected, and Enter, all before the palette is drawn.
    await page.keyboard.type("motix");
    await page.keyboard.press("Backspace");
    await page.keyboard.type("j");
    await page.keyboard.press("Enter");
    await expect(dialog(page)).toHaveCount(0);
    // Nothing reached the page behind: the focused theme button was not pressed.
    await expect(theme).toBeFocused();
    await expect(theme).toHaveAttribute("aria-label", label ?? "");
    gate.resolve();
    await expectOpen(page);
    await expect(input(page)).toHaveValue("motij");
    await expect(active(page)).toHaveText(/^Motijheel/u);
    // A key after the palette is drawn joins the buffered ones.
    await page.keyboard.type("h");
    await expect(input(page)).toHaveValue("motijh");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/station\/motijheel$/u);
    await expect(page.getByRole("heading", { level: 1, name: "Motijheel" })).toBeFocused();
  } finally {
    // Release the request even after a failed assertion, so that failure is reported and not a teardown stall.
    gate.resolve();
  }
});

test("The trigger opens the palette, and a click on the scrim closes it with focus back on the trigger", async ({
  page,
}) => {
  await open(page);
  await trigger(page).click();
  await expectOpen(page);
  // Above the box, on the scrim.
  await page.mouse.click(5, 5);
  await expect(dialog(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();
});

test("An empty search lists the actions then the 16 stations, and the arrows and the pointer move the one active row", async ({
  page,
  browserName,
}) => {
  await open(page);
  await shortcut(page);
  await expectOpen(page);
  await expect(
    dialog(page).getByRole("group", { name: "Actions" }).getByRole("option"),
  ).toHaveCount(5);
  await expect(
    dialog(page).getByRole("group", { name: "Stations" }).getByRole("option"),
  ).toHaveCount(16);
  // The computed accessibility tree lists every row as an option of its named group (see ax-tree.ts).
  if (browserName === "chromium") {
    expect(await chromiumOptionTree(page), "options in Chromium's computed tree").toEqual([
      ...Array.from({ length: 5 }, () => ["group", "actions", "listbox"]),
      ...Array.from({ length: 16 }, () => ["group", "stations", "listbox"]),
    ]);
  }
  expect(await optionContexts(dialog(page).getByRole("listbox"))).toEqual(
    Array.from({ length: 21 }, () => "group"),
  );
  await expect(active(page)).toHaveCount(1);
  await expect(active(page)).toContainText("Use my location");
  await expect(active(page).locator(".palette__enter")).toBeVisible();
  await expect(option(page, "Route and fare").locator(".palette__enter")).toBeHidden();
  // ArrowUp from the first row wraps to the last station, scrolled into the list's view.
  await page.keyboard.press("ArrowUp");
  await expect(active(page)).toContainText("Motijheel");
  await expect(active(page)).toBeInViewport();
  const id = await active(page).getAttribute("id");
  await expect(input(page)).toHaveAttribute("aria-activedescendant", id ?? "missing");
  await page.keyboard.press("ArrowDown");
  await expect(active(page)).toContainText("Use my location");
  await expect(active(page)).toBeInViewport();
  await option(page, "Line").hover();
  await expect(active(page)).toContainText("Line");
  await expect(input(page)).toBeFocused();
});

test("Enter on a station opens Station detail and brings a peeking sheet to half", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole("button", { name: /^Resize panel/u }).focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  await trigger(page).click();
  await expectOpen(page);
  await page.keyboard.type("farm");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/station\/farmgate$/u);
  await expect(page.getByRole("heading", { level: 1, name: /Farmgate/u })).toBeFocused();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "half");
});

test("Over directions, Use my location focuses the start field and asks for no position", async ({
  page,
}) => {
  const geolocationCalls = await countGeolocation(page);
  // Not `open`: Nearby on a phone shows no trigger, but the shortcut works once the launcher has loaded.
  await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await page
    .getByRole("button", { name: NAME, includeHidden: true })
    .first()
    .waitFor({ state: "attached" });
  await searchForPlace(page, "motijheel");
  await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeFocused();
  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.type("location");
  await expect(active(page)).toContainText("Use my location");
  await page.keyboard.press("Enter");
  const start = page.getByRole("button", { name: /, change the end$/u });
  await expect(start).toBeFocused();
  // The start field opens the search with the one Use my location beside it.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  expect(await geolocationCalls()).toBe(0);
});

test("Use my location shows Nearby with its button focused, asks for no position and calls no Google host", async ({
  page,
}) => {
  const geolocationCalls = await countGeolocation(page);
  const stub = await open(page);
  const before = await stub.calls();
  await shortcut(page);
  await expectOpen(page);
  await expect(active(page)).toContainText("Use my location");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/$/u);
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "half");
  await expect(page.locator("button.ns-locate")).toBeFocused();
  expect(await geolocationCalls()).toBe(0);
  const after = await stub.calls();
  expect(after.scriptUrls).toEqual(before.scriptUrls);
  expect(after.autocomplete).toEqual(before.autocomplete);
  expect(after.routes).toEqual(before.routes);
  expect(stub.blocked).toEqual([]);
});

for (const { width, theme } of [
  { width: 390, theme: "light" },
  { width: 1280, theme: "dark" },
] as const) {
  test(`The palette passes axe with results and with no match at ${width} px in ${theme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
    await open(page);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    const box = await trigger(page).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await trigger(page).click();
    await expectOpen(page);
    expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
    // The fixture scans the empty state the test ends on.
    await page.keyboard.type("Sadarghat");
    await expect(dialog(page).getByRole("option")).toHaveCount(0);
    await expect(dialog(page).getByRole("status")).toHaveText(
      "No results Try a station name, or an action like “Theme”.",
    );
  });
}

test("Under reduced motion the palette opens with no visible motion", async ({ page }) => {
  // Before the visit: in Firefox the helper first opens another page to keep the emulation.
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  await shortcut(page);
  await expectOpen(page);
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

test("Under reduced transparency the palette's box is solid", async ({ page, browserName }) => {
  test.skip(
    browserName !== "chromium",
    "Only Chromium can emulate the preference, through DevTools",
  );
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
  });
  await open(page);
  expect(await mediaMatches(page, "(prefers-reduced-transparency: reduce)")).toBe(true);
  await shortcut(page);
  await expectOpen(page);
  const box = await dialog(page).evaluate((node) => {
    const style = getComputedStyle(node);
    return { background: style.backgroundColor, filter: style.backdropFilter };
  });
  expect(box.filter).toBe("none");
  // An opaque colour: rgb(), or rgba() with alpha 1.
  expect(box.background).toMatch(/^rgb\(|^rgba\(.*,\s*1\)$/u);
});

test("Under forced colours the palette's box has an edge and the active row an outline", async ({
  page,
  browserName,
}) => {
  test.skip(browserName === "webkit", "WebKit does not emulate forced colours");
  await emulateMedia(page, { forcedColors: "active" });
  await open(page);
  expect(await mediaMatches(page, "(forced-colors: active)")).toBe(true);
  await shortcut(page);
  await expectOpen(page);
  expect(await dialog(page).evaluate((node) => getComputedStyle(node).borderTopStyle)).toBe(
    "solid",
  );
  expect(await active(page).evaluate((node) => getComputedStyle(node).outlineStyle)).toBe("solid");
});
