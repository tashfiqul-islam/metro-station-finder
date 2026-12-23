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

/**
 * planning#195: the command palette in the real build. Ctrl+K (or the trigger) opens a modal dialog with focus in its
 * input and the page behind inert; Escape, the shortcut again and the scrim close it and focus goes back; Enter runs
 * the active row. Every page opens with the Maps stub; "Use my location" from the palette asks for no position and
 * makes no Google request. Synthetic data only.
 */
const NAME = "Search stations and actions";
const dialog = (page: Page) => page.getByRole("dialog", { name: NAME });
const input = (page: Page) => dialog(page).getByRole("combobox", { name: NAME });
const option = (page: Page, name: string) =>
  dialog(page).getByRole("option", { name: new RegExp(`^${name}`, "u") });
const active = (page: Page) => dialog(page).locator('[role="option"][aria-selected="true"]');
/** The trigger drawn at this width: the wide one from 1180 px, the icon button below. */
const trigger = (page: Page) =>
  page.getByRole("group", { name: "App controls" }).getByRole("button", { name: NAME });

/** Counts geolocation requests from the first script on: the palette must never make one (decision 4). */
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
  // The trigger is its own lazy chunk with no loading state: wait for it, then check it (planning#255).
  await triggerReady(page);
  // planning#355: Nearby on a phone draws no header controls; the shortcut still opens the palette there.
  if (await page.locator(".ctl-cluster").isVisible()) await expect(trigger(page)).toBeVisible();
  return stub;
}

/** Ctrl+K, as a rider presses it; the app takes Cmd+K too. */
const shortcut = (page: Page) => page.keyboard.press("Control+k");

async function expectOpen(page: Page): Promise<void> {
  // The palette is its own lazy chunk, fetched on the first opening with no loading state: wait for it (planning#255).
  await dialog(page).waitFor();
  await expect(dialog(page)).toBeVisible();
  await expect(input(page)).toBeFocused();
}

test("planning#195 AC1 Ctrl+K opens the palette, Tab never reaches the page behind, and Ctrl+K or Escape closes it with focus back", async ({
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

  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(theme).toBeFocused();
});

test("planning#307 the launcher is a lazy chunk: Ctrl+K before it arrives does nothing and breaks nothing, and once it is in Ctrl+K opens the palette", async ({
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
    // Not "load": Firefox holds the load event for the parked chunk's import, so the page would never finish loading.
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
    // Release the parked request even when an assertion failed, so the failure is reported, not a teardown stall.
    gate.resolve();
  }
});

test("planning#335 keys typed right after the first Ctrl+K, while the palette's chunk loads, reach its input; Enter waits for it", async ({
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
    // Release the parked request even when an assertion failed, so the failure is reported, not a teardown stall.
    gate.resolve();
  }
});

test("planning#195 review: after a Tab out of the input, Escape still closes the palette and focus returns", async ({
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
});

test("planning#195 review: after a click on the footer, the input keeps focus and Escape closes the palette", async ({
  page,
}) => {
  await open(page);
  const theme = page.getByRole("button", { name: /^Theme: /u });
  await theme.focus();
  await shortcut(page);
  await expectOpen(page);
  await dialog(page).locator(".palette__foot").click();
  await expect(input(page)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(theme).toBeFocused();
});

test("planning#195 AC1 the trigger opens the palette; a click on the scrim closes it and focus returns to the trigger", async ({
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

test("planning#195 the shortcut is left to a text field outside the palette", async ({ page }) => {
  await open(page, "/");
  const field = page.getByRole("combobox", { name: "Search a place or station" });
  await field.focus();
  await shortcut(page);
  await expect(dialog(page)).toBeHidden();
  await expect(field).toBeFocused();
});

test("planning#195 AC2 AC4 the empty query lists actions then 16 stations; the arrows and the pointer move the one active row into view", async ({
  page,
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

// planning#242: see e2e/ax-tree.ts. Chromium's computed tree on chromium and mobile-chrome; the option's required
// context on every project.
test("planning#242 AC2 the computed accessibility tree lists every result as an option of its named group", async ({
  page,
  browserName,
}) => {
  await open(page);
  await shortcut(page);
  await expectOpen(page);
  await expect(dialog(page).getByRole("option")).toHaveCount(21);
  if (browserName === "chromium") {
    expect(await chromiumOptionTree(page), "options in Chromium's computed tree").toEqual([
      ...Array.from({ length: 5 }, () => ["group", "actions", "listbox"]),
      ...Array.from({ length: 16 }, () => ["group", "stations", "listbox"]),
    ]);
  }
  expect(await optionContexts(dialog(page).getByRole("listbox"))).toEqual(
    Array.from({ length: 21 }, () => "group"),
  );
});

test("planning#195 AC3 typing filters, and no match shows the empty state as a status", async ({
  page,
}) => {
  await open(page);
  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.type("farm");
  await expect(dialog(page).getByRole("option")).toHaveText([/Farmgate/u]);
  await input(page).fill("Sadarghat");
  await expect(dialog(page).getByRole("option")).toHaveCount(0);
  await expect(dialog(page).getByRole("status")).toHaveText(
    "No results Try a station name, or an action like “Theme”.",
  );
  await expect(input(page)).toHaveAttribute("aria-expanded", "false");
});

test("planning#195 AC5 Enter on Settings navigates in the page, closes the palette and focuses the h1", async ({
  page,
}) => {
  await open(page);
  await page.evaluate(() => Reflect.set(window, "metroKept", true));
  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.type("settings");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/settings$/u);
  await expect(dialog(page)).toBeHidden();
  await expect(
    page.getByRole("heading", { level: 1, name: "Settings", exact: true }),
  ).toBeFocused();
  // In the page: no reload.
  expect(await page.evaluate(() => Reflect.get(window, "metroKept") === true)).toBe(true);
});

test("planning#195 AC5 Enter on a station opens Station detail with a peeking sheet at half", async ({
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

test("planning#355 over the directions view, Use my location focuses the start field and asks for no position", async ({
  page,
}) => {
  const geolocationCalls = await countGeolocation(page);
  // Not `open`: a phone's Nearby header shows no palette trigger (the floating card takes its place), but the shortcut
  // still opens the palette once the launcher has loaded with the trigger.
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
  const start = page.getByRole("button", { name: /, change the start$/u });
  await expect(start).toBeFocused();
  // The start field opens the search with the one Use my location beside it.
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Use my location" })).toBeVisible();
  expect(await geolocationCalls()).toBe(0);
});

test("planning#195 AC6 Use my location shows Nearby with the sheet at half and its button focused, asking for no position and calling no Google host", async ({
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
  // The screen's one Use my location button (planning#355).
  await expect(page.locator("button.ns-locate")).toBeFocused();
  expect(await geolocationCalls()).toBe(0);
  const after = await stub.calls();
  expect(after.scriptUrls).toEqual(before.scriptUrls);
  expect(after.autocomplete).toEqual(before.autocomplete);
  expect(after.routes).toEqual(before.routes);
  expect(stub.blocked).toEqual([]);
});

test("planning#195 AC7 the theme action switches to dark and then offers light", async ({
  page,
}) => {
  await open(page);
  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.type("theme");
  await expect(dialog(page).getByRole("option")).toHaveText(["Switch to dark theme"]);
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await shortcut(page);
  await expectOpen(page);
  await page.keyboard.type("theme");
  await expect(dialog(page).getByRole("option")).toHaveText(["Switch to light theme"]);
});

for (const width of [390, 1280] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`planning#195 AC10 axe passes with the palette open from the trigger and from the shortcut at ${String(width)} px in ${theme}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 800 });
      await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
      await open(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      // The 44 px target holds for the trigger drawn at this width.
      const box = await trigger(page).boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await trigger(page).click();
      await expectOpen(page);
      expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(dialog(page)).toBeHidden();
      await shortcut(page);
      await expectOpen(page);
      await page.keyboard.type("Sadarghat");
      await expect(dialog(page).getByRole("status")).toContainText("No results");
      expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
    });
  }
}

test("planning#195 AC10 reduced motion: the palette opens with no visible motion", async ({
  page,
}) => {
  // Before the visit: in Firefox the helper first opens /robots.txt to keep the emulation (fixtures.ts).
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

test("planning#195 AC10 reduced transparency: the box is solid and axe passes", async ({
  page,
  browserName,
}) => {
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
  expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
});

test("planning#195 AC10 forced colours: the box has an edge, the active row a system outline, and axe passes", async ({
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
  expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
});
