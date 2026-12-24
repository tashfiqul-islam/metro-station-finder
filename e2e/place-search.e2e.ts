import type { Locator, Page } from "@playwright/test";

import {
  chromiumGroupChildren,
  chromiumOptionTree,
  groupChildren,
  optionContexts,
} from "./ax-tree";
import { animationsSettled, axeBuilder, expect, screenReady, test } from "./fixtures";
import {
  MAPS_SCRIPT,
  expectNoCoordinateInApi,
  installMapsStub,
  placeOptions,
  placeQuery,
  openStart,
  placeSearch,
  searchForPlace,
  stubGeolocation,
  trackApiRequests,
} from "./maps-stub";
import type { MapsStub, StubOptions } from "./maps-stub";

/**
 * The one search field over stations (our own data) and places (Google, through our own combobox). Debounce and
 * request counts are read on Playwright's paused clock, so "nothing was asked" is read after the time the request
 * would have taken, never after a sleep.
 */
const NOTICE = "Place search is unavailable right now. Station names still work.";
const NO_CONNECTION =
  "You’re offline. Stations and fares still work. Place search returns when you reconnect.";
/** The directions sheet's summary of the walk. */
const ROUTE_TEXT = "15 min walk, about 1.2 km";
const summary = (page: Page): Locator => page.locator(".dir-summary output");
const GOOD_FIX = { lat: 23.87, lng: 90.367, accuracy: 20 } as const;
const DEBOUNCE_MS = 180;
/** "Agargaon" in Bangla. */
const AGARGAON_BN = "\u0986\u0997\u09BE\u09B0\u0997\u09BE\u0981\u0993";
const START = new Date("2026-01-01T00:00:00Z");
const PAUSED_AT = new Date("2026-01-01T00:01:00Z");

async function open(page: Page, options: StubOptions = {}, theme?: "light" | "dark") {
  if (theme !== undefined) {
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), theme);
  }
  const stub = await installMapsStub(page, options);
  await page.goto("/");
  await screenReady(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  await expect(placeSearch(page)).toBeVisible();
  return stub;
}

/** The same, on a clock that only moves when the test says so (set up before the page loads). */
async function openOnPausedClock(page: Page, options: StubOptions = {}) {
  await page.clock.install({ time: START });
  const stub = await open(page, options);
  // The clock is paused only once the libraries are in the app's hands: the jump would fire the load watchdog.
  await stub.loaded();
  await expect
    .poll(async () => (await stub.calls()).librariesImported.toSorted())
    .toEqual(["maps", "places", "routes"]);
  await expect(page.locator(".gmap[data-ready]")).toHaveCount(1);
  await page.clock.pauseAt(PAUSED_AT);
  return stub;
}

const heading = (page: Page, name: string): Locator =>
  page.getByRole("heading", { level: 2, name });
const listbox = (page: Page): Locator => page.getByRole("listbox", { name: "Suggestions" });
const stationOptions = (page: Page): Locator =>
  page.getByRole("group", { name: "Stations", exact: true }).getByRole("option");
const locateButton = (page: Page): Locator => page.locator("button.ns-locate");
const snap = (page: Page): Promise<string | null> => page.locator(".app").getAttribute("data-snap");
const calls = async (stub: MapsStub) => (await stub.calls()).autocomplete;

/**
 * Two animation frames: every render and effect the last change caused has run by then, so "nothing more happened" is
 * read after it had its chance. Not on the paused clock: frames stop there.
 */
const afterRender = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

/** Pretends the browser reports no connection, until `reconnect` runs. */
async function noConnection(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Reflect.set(window, "__connected", false);
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => Reflect.get(window, "__connected") !== false,
    });
  });
}

/**
 * Loads the stub's libraries with one real query and asks for its places once, on the paused clock: the load
 * runs in real time, so the pause is let pass only when the libraries are in the app's hands. Leaves exactly one
 * request recorded, which is what the volume tests then compare against.
 */
async function warmUp(page: Page, stub: MapsStub): Promise<void> {
  await placeSearch(page).fill(placeQuery("uttara"));
  await stub.loaded();
  await expect
    .poll(async () => (await stub.calls()).librariesImported.toSorted())
    .toEqual(["maps", "places", "routes"]);
  await page.clock.runFor(DEBOUNCE_MS);
  await expect.poll(async () => (await calls(stub)).length).toBe(1);
  await expect(placeOptions(page).first()).toBeVisible();
}

test.describe("what Google is asked", () => {
  test.afterEach(async ({ page }) => {
    // Some tests pause the clock: let it run, so the end-of-test checks can use timers.
    await page.clock.resume();
  });

  test("Google is asked nothing for one or two characters or a whole station name, and once 180 ms after other typing stops", async ({
    page,
  }) => {
    const stub = await openOnPausedClock(page);
    const field = placeSearch(page);
    // Warm-up: one real query loads the library and proves requests are recorded, so what follows can only
    // add requests if the rules let one through.
    await warmUp(page, stub);
    for (const text of [
      "m",
      "mo",
      "  mo  ",
      "Motijheel",
      "karwan bazar",
      "mirpur-11",
      "Farmagate",
      // The whole name in Bangla.
      AGARGAON_BN,
    ]) {
      await field.fill(text);
      await expect(stationOptions(page).first()).toBeVisible();
      await page.clock.runFor(DEBOUNCE_MS * 5);
    }
    expect((await calls(stub)).map((call) => call.input)).toEqual([placeQuery("uttara")]);
    // Any other text is asked once, whole, when no key has been pressed for the pause.
    await field.fill("");
    await field.pressSequentially("Dhaka Ar");
    await page.clock.runFor(DEBOUNCE_MS - 1);
    expect(await calls(stub)).toHaveLength(1);
    await page.clock.runFor(1);
    await expect.poll(async () => (await calls(stub)).length).toBe(2);
    expect((await calls(stub))[1]?.input).toBe("Dhaka Ar");
    await page.clock.runFor(DEBOUNCE_MS * 10);
    expect(await calls(stub)).toHaveLength(2);
  });

  test("The Maps script loads once when the app opens, and Places is asked nothing until a text wants places", async ({
    page,
  }) => {
    const stub = await open(page);
    await stub.loaded();
    await expect.poll(async () => (await stub.calls()).scriptUrls.length).toBe(1);
    const field = placeSearch(page);
    await field.focus();
    await afterRender(page);
    expect((await stub.calls()).scriptUrls).toHaveLength(1);
    await field.fill("mo");
    await expect(stationOptions(page).first()).toBeVisible();
    await field.fill("Karwan Bazar");
    await expect(stationOptions(page)).toHaveCount(1);
    await afterRender(page);
    expect(await calls(stub)).toEqual([]);
    // A text that asks for places is asked, on the script already loaded.
    await field.fill(placeQuery("uttara"));
    await expect(placeOptions(page).first()).toBeVisible();
    expect((await stub.calls()).scriptUrls).toHaveLength(1);
    expect(await calls(stub)).toHaveLength(1);
  });

  test("One search is one Google session, kept to the Dhaka area, that ends with a single place fetch", async ({
    page,
  }) => {
    const stub = await open(page);
    const field = placeSearch(page);
    await field.fill(placeQuery("uttara"));
    await stub.loaded();
    await expect.poll(async () => (await calls(stub)).length).toBe(1);
    await field.fill(`${placeQuery("uttara")} 7`);
    await expect.poll(async () => (await calls(stub)).length).toBe(2);
    const [a, b] = await calls(stub);
    expect(b?.token).toBe(a?.token);
    expect(a?.includedRegionCodes).toEqual(["bd"]);
    const { north = 0, south = 0, east = 0, west = 0 } = a?.locationRestriction ?? {};
    // The whole line is inside the box, from Uttara North (23.869, 90.367) to Motijheel (23.728, 90.419).
    expect(north).toBeGreaterThan(23.87);
    expect(south).toBeLessThan(23.72);
    expect(east).toBeGreaterThan(90.419);
    expect(west).toBeLessThan(90.36);
    // The Dhaka area, not the country.
    expect(north - 23.87).toBeLessThan(0.2);
    expect(east - west).toBeLessThan(0.5);
    await expect(placeOptions(page).first()).toBeVisible();
    await field.press("ArrowDown");
    await field.press("Enter");
    await expect(heading(page, "Uttara North")).toBeFocused();
    expect((await stub.calls()).fetchFields).toEqual([["location"]]);
    await openStart(page);
    await field.fill(placeQuery("motijheel"));
    await expect.poll(async () => (await calls(stub)).length).toBe(3);
    const third = (await calls(stub))[2];
    expect(third?.token).not.toBe(a?.token);
    // Still exactly one fetchFields: asking again for suggestions does not fetch a place.
    expect((await stub.calls()).fetchFields).toHaveLength(1);
  });
});

test.describe("the list and the keys", () => {
  test("The list shows stations with the match marked, then places, then the Google Maps attribution outside the list", async ({
    page,
    browserName,
  }) => {
    const stub = await open(page);
    const field = placeSearch(page);
    await field.fill("mir");
    await stub.loaded();
    await expect(placeOptions(page)).toHaveCount(2);
    await expect(stationOptions(page)).toHaveCount(2);
    await expect(field).toHaveAttribute("aria-expanded", "true");
    const stations = stationOptions(page);
    await expect(stations.first().locator(".option__match")).toHaveText("Mir");
    await expect(stations.first()).toContainText("Mirpur 11");
    await expect(stations.first()).toContainText("Stop 5 of 16");
    // The Stations group, then the Places group, then, right after the list and outside it, the attribution.
    const order = await listbox(page).evaluate((list) => [
      ...[...list.children].map((node) => node.getAttribute("role")),
      list.nextElementSibling?.className,
    ]);
    expect(order).toEqual(["group", "group", "search__attr"]);
    const labels = await listbox(page)
      .getByRole("group")
      .evaluateAll((groups) => groups.map((group) => group.textContent.slice(0, 8)));
    expect(labels[0]).toContain("Stations");
    expect(labels[1]).toContain("Places");
    const attribution = page.getByText("Google Maps", { exact: true });
    await expect(attribution).toBeVisible();
    await expect(attribution).toHaveAttribute("translate", "no");
    const facts = await attribution.evaluate((node) => ({
      role: node.getAttribute("role"),
      focusable: node.tabIndex >= 0,
      inList: node.closest("[role=listbox]") !== null,
      afterList: node.previousElementSibling?.getAttribute("role") === "listbox",
    }));
    expect(facts).toEqual({ role: null, focusable: false, inList: false, afterList: true });
    await expect(page.getByRole("option")).toHaveCount(4);
    // A group holds only options, and every option belongs to a group of the list.
    if (browserName === "chromium") {
      expect(await chromiumOptionTree(page), "options in Chromium's computed tree").toEqual([
        ["group", "stations", "listbox"],
        ["group", "stations", "listbox"],
        ["group", "places", "listbox"],
        ["group", "places", "listbox"],
      ]);
      expect(await chromiumGroupChildren(page)).toEqual([
        ["option", "option"],
        ["option", "option"],
      ]);
    }
    expect(await optionContexts(listbox(page))).toEqual(["group", "group", "group", "group"]);
    expect(await groupChildren(listbox(page))).toEqual([
      ["option", "option"],
      ["option", "option"],
    ]);
  });

  test("The arrows move across both groups and skip the attribution row", async ({ page }) => {
    const stub = await open(page);
    const field = placeSearch(page);
    await field.fill("mir");
    await stub.loaded();
    await expect(placeOptions(page)).toHaveCount(2);
    const options = page.getByRole("option");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    const activeIndex = async (): Promise<number> => {
      const id = (await field.getAttribute("aria-activedescendant")) ?? "";
      const ids = await options.evaluateAll((nodes) => nodes.map((node) => node.id));
      return ids.indexOf(id);
    };
    const seen: number[] = [0];
    for (let step = 0; step < 4; step += 1) {
      await field.press("ArrowDown");
      await expect.poll(activeIndex).toBe((step + 1) % 4);
      seen.push((step + 1) % 4);
    }
    expect(seen).toEqual([0, 1, 2, 3, 0]);
    await field.press("ArrowUp");
    await expect.poll(activeIndex).toBe(3);
  });

  test('"/" focuses the field from outside a text field, and is not typed', async ({ page }) => {
    await open(page);
    const field = placeSearch(page);
    await expect(field).not.toBeFocused();
    // The privacy line is plain text outside the field.
    await page.locator("#consent").click();
    await page.keyboard.press("/");
    await expect(field).toBeFocused();
    await expect(field).toHaveValue("");
    // Inside the field "/" is a character.
    await page.keyboard.press("/");
    await expect(field).toHaveValue("/");
  });

  test("Targets are at least 44 px and Tab goes from the field to its clear button, then the one Use my location", async ({
    page,
  }) => {
    await open(page);
    const field = placeSearch(page);
    await field.fill("mir");
    await expect(page.getByRole("option").first()).toBeVisible();
    await animationsSettled(page);
    const sizes = await page.evaluate(() =>
      [
        ".search__input",
        ".search__clear",
        "[role=option]",
        "button.ns-locate",
        ".ns-privacy__more summary",
      ].map((selector) => {
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return { selector, width: box?.width ?? 0, height: box?.height ?? 0 };
      }),
    );
    for (const { selector, width, height } of sizes) {
      expect(width, `${selector} width`).toBeGreaterThanOrEqual(44);
      expect(height, `${selector} height`).toBeGreaterThanOrEqual(44);
    }
    await expect(page.getByRole("button", { name: "Use my location" })).toHaveCount(1);
    await field.press("Tab");
    await expect(page.getByRole("button", { name: "Clear search" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(locateButton(page)).toBeFocused();
  });
});

test.describe("places and routes together", () => {
  test("A place replaces a picked station and a pick replaces a place; each place asks for one route", async ({
    page,
  }) => {
    const stub = await open(page);
    const field = placeSearch(page);
    await field.fill("farm");
    await field.press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
    await expect(page.locator(".ticket")).toHaveCount(1);
    expect((await stub.calls()).routes).toEqual([]);
    await searchForPlace(page, "uttara");
    await expect(heading(page, "Uttara North")).toBeFocused();
    await expect(summary(page)).toContainText(ROUTE_TEXT);
    await expect(page.locator(".ticket")).toHaveCount(0);
    await expect(page.getByRole("article")).toHaveCount(1);
    await expect(page.locator("body")).not.toContainText(/sample data/iu);
    expect((await stub.calls()).routes).toHaveLength(1);
    await openStart(page);
    await field.fill("farm");
    await field.press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
    await expect(page.locator(".result")).toHaveCount(0);
    expect((await stub.calls()).routes).toHaveLength(1);
    // One search field and none of Google's own.
    await expect(page.getByRole("combobox")).toHaveCount(1);
    await expect(page.locator("gmp-place-autocomplete, .pac-container")).toHaveCount(0);
  });

  test("A good fix asks for one route; a theme change and a station pick ask for no more", async ({
    page,
  }) => {
    await stubGeolocation(page, GOOD_FIX);
    const stub = await open(page);
    await locateButton(page).click();
    await stub.routed();
    await expect(summary(page)).toContainText(ROUTE_TEXT);
    expect((await stub.calls()).routes).toHaveLength(1);
    const theme = page.getByRole("button", { name: /theme/iu });
    if (await theme.isVisible()) {
      const before = (await theme.getAttribute("aria-label")) ?? "";
      await theme.click();
      await expect(theme).not.toHaveAttribute("aria-label", before);
    } else {
      // Nearby on a phone draws no theme button: the theme changes in Settings, and the result is kept.
      const nav = page.getByRole("navigation", { name: "Sections" });
      await nav.getByRole("link", { name: "Settings", exact: true }).click();
      await page
        .getByRole("group", { name: "Theme", exact: true })
        .locator("label")
        .filter({ has: page.getByRole("radio", { name: "Dark", exact: true }) })
        .click();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await nav.getByRole("link", { name: "Nearby", exact: true }).click();
    }
    await afterRender(page);
    expect((await stub.calls()).routes).toHaveLength(1);
    await openStart(page);
    await placeSearch(page).fill("farm");
    await placeSearch(page).press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
    await afterRender(page);
    expect((await stub.calls()).routes).toHaveLength(1);
  });

  test("A rough fix asks Google for no route and sends no position to our /api", async ({
    page,
  }) => {
    await stubGeolocation(page, { lat: 23.87, lng: 90.367, accuracy: 25_000 });
    const stub = await open(page);
    await stub.loaded();
    const apiRequests = trackApiRequests(page);
    await locateButton(page).click();
    await expect(
      page.getByRole("group", { name: /found your position only roughly/u }),
    ).toBeVisible();
    await afterRender(page);
    await expectNoCoordinateInApi(page, apiRequests);
    const seen = await stub.calls();
    expect(seen.scriptUrls).toHaveLength(1);
    expect(seen.routes).toEqual([]);
  });

  test("Typing while the script loads is kept; the places arrive after it", async ({ page }) => {
    // The app asks for the script when it opens; it is held while the user types.
    const script = page.waitForRequest(MAPS_SCRIPT);
    const stub = await open(page, { holdScript: true });
    const field = placeSearch(page);
    await field.fill(placeQuery("uttara"));
    await script;
    await expect.poll(async () => (await stub.calls()).scriptUrls.length).toBe(1);
    await expect(field).toHaveValue(placeQuery("uttara"));
    // Waiting for places: no places, no notice, and not an empty state either.
    await expect(placeOptions(page)).toHaveCount(0);
    await expect(page.locator(".empty")).toHaveCount(0);
    stub.releaseScript();
    await expect(placeOptions(page).first()).toBeVisible({ timeout: 10_000 });
    await expect(field).toBeFocused();
  });

  test("No position reaches our /api on the place or the route path", async ({ page }) => {
    await stubGeolocation(page, GOOD_FIX);
    const stub = await open(page);
    const apiRequests = trackApiRequests(page);
    await locateButton(page).click();
    await stub.routed();
    await expect(summary(page)).toContainText(ROUTE_TEXT);
    await searchForPlace(page, "motijheel");
    await expect(heading(page, "Motijheel")).toBeFocused();
    await expectNoCoordinateInApi(page, apiRequests);
  });

  test("A place that cannot be fetched shows the fixed notice with no cause, and station search still works", async ({
    page,
  }) => {
    const stub = await open(page, { fetchFails: true });
    const field = placeSearch(page);
    await field.fill(placeQuery("uttara"));
    await stub.loaded();
    await expect(placeOptions(page).first()).toBeVisible();
    await field.press("ArrowDown");
    await field.press("Enter");
    await expect(page.getByRole("alert")).toHaveText(NOTICE);
    await expect(page.locator("body")).not.toContainText("secret");
    expect((await stub.calls()).fetchFields).toHaveLength(1);
    await expect(page.getByRole("article")).toHaveCount(0);
    await field.fill("farm");
    await field.press("Enter");
    await expect(heading(page, "Farmgate")).toBeFocused();
  });
});

test.describe("places that cannot be asked for", () => {
  test("Offline, the notice shows, station search still works, no request is made, and places return with the connection", async ({
    page,
  }) => {
    await noConnection(page);
    const stub = await open(page);
    const field = placeSearch(page);
    const status = page.getByRole("status").filter({ hasText: NO_CONNECTION });
    await expect(status).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await field.fill("karwan");
    await expect(stationOptions(page)).toHaveCount(1);
    // No Places group and no attribution row; the status region keeps the offline words.
    await expect(page.getByRole("group", { name: "Places", exact: true })).toHaveCount(0);
    await expect(status).toBeVisible();
    await expect(listbox(page)).not.toContainText(NOTICE);
    await expect(page.getByText("Google Maps")).toHaveCount(0);
    await expect(placeOptions(page)).toHaveCount(0);
    await field.press("Enter");
    await expect(heading(page, "Karwan Bazar")).toBeFocused();
    expect((await stub.calls()).scriptUrls).toEqual([]);
    // When the connection returns the notice goes and places are offered again.
    await page.evaluate(() => {
      Reflect.set(window, "__connected", true);
      window.dispatchEvent(new Event("online"));
    });
    await expect(page.getByText(NO_CONNECTION)).toHaveCount(0);
    await field.fill(placeQuery("uttara"));
    await stub.loaded();
    await expect(placeOptions(page).first()).toBeVisible();
  });

  test.describe("when the Maps script cannot load", () => {
    test.use({ allowedConsoleError: /Failed to load resource|ERR_FAILED/u });

    test("With no Maps script the notice shows under the list or the empty state, stations stay and no attribution is drawn", async ({
      page,
    }) => {
      await open(page, { scriptFails: true });
      const field = placeSearch(page);
      await field.fill("mir");
      await expect(stationOptions(page)).toHaveCount(2);
      await expect(page.getByRole("group", { name: "Places", exact: true })).toHaveCount(0);
      await expect(page.getByRole("status").filter({ hasText: NOTICE })).toBeVisible();
      await expect(page.getByText("Google Maps")).toHaveCount(0);
      // Not an interruption: a status region, not an alert.
      await expect(page.getByRole("alert")).toHaveCount(0);
      await field.fill("Nowhere Town");
      await expect(page.locator(".empty")).toContainText("No station matches that name.");
      await expect(page.locator("output .notice")).toContainText(NOTICE);
      await field.fill("mir");
      await field.press("Enter");
      await expect(heading(page, "Mirpur 11")).toBeFocused();
    });
  });

  test("A failed places request shows the notice with no cause, and typing again asks again", async ({
    page,
    browserName,
  }) => {
    const stub = await open(page, { suggestFails: true });
    const field = placeSearch(page);
    await field.fill("Nowhere Town");
    await stub.loaded();
    await expect.poll(async () => (await calls(stub)).length).toBe(1);
    await expect(page.locator("output .notice")).toContainText(NOTICE);
    await expect(page.locator("output .notice")).toBeVisible();
    await expect(page.locator(".empty")).toContainText("No station matches that name.");
    await expect(field).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator("body")).not.toContainText("secret");
    await field.fill("mir");
    await expect(page.getByRole("status").filter({ hasText: NOTICE })).toBeVisible();
    await expect(page.getByRole("group", { name: "Places", exact: true })).toHaveCount(0);
    await expect(page.getByText("Google Maps")).toHaveCount(0);
    if (browserName === "chromium") {
      expect(await chromiumGroupChildren(page)).toEqual([["option", "option"]]);
    }
    expect(await groupChildren(listbox(page))).toEqual([["option", "option"]]);
    await field.fill("mirp");
    await expect.poll(async () => (await calls(stub)).length).toBe(3);
    await expect(stationOptions(page)).toHaveCount(2);
  });
});

test.describe("the list over the map", () => {
  for (const size of [
    { width: 390, height: 844 },
    { width: 1280, height: 800 },
  ]) {
    test(`At ${size.width} px the open list sits under the field, is not clipped or covered, and is as wide as the field`, async ({
      page,
    }) => {
      await page.setViewportSize(size);
      const stub = await open(page);
      await placeSearch(page).fill("mir");
      await stub.loaded();
      await expect(placeOptions(page)).toHaveCount(2);
      // The list opens in the search card, which floats over the map on a phone; no sheet is drawn.
      await expect(page.locator(".app")).toHaveAttribute("data-sheet", "none");
      await animationsSettled(page);
      const geometry = await page.evaluate(() => {
        const list = document.querySelector<HTMLElement>("[role=listbox]");
        const field = document.querySelector<HTMLElement>(".search");
        const scroll = document.querySelector<HTMLElement>(".panel__scroll");
        if (list === null || field === null || scroll === null) return null;
        const rect = list.getBoundingClientRect();
        const fieldRect = field.getBoundingClientRect();
        const clipped: string[] = [];
        for (let node = list.parentElement; node !== null; node = node.parentElement) {
          const style = getComputedStyle(node);
          const box = node.getBoundingClientRect();
          if (
            !(style.overflowX === "visible" && style.overflowY === "visible") &&
            (rect.left < box.left - 0.5 ||
              rect.right > box.right + 0.5 ||
              rect.top < box.top - 0.5 ||
              rect.bottom > box.bottom + 0.5)
          ) {
            clipped.push(node.className || node.tagName);
          }
          // A fixed box (the floating search card) is not clipped by the overflow of its ancestors.
          if (style.position === "fixed") break;
        }
        const attr = document.querySelector<HTMLElement>(".search__attr");
        if (attr === null) return null;
        const options = [...list.querySelectorAll<HTMLElement>("[role=option]")];
        const covered = options.filter((option) => {
          const box = option.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return hit === null || !option.contains(hit);
        }).length;
        // The attribution follows the list, outside it; it must be on screen and not covered.
        const attrRect = attr.getBoundingClientRect();
        const attrHit = document.elementFromPoint(
          attrRect.left + attrRect.width / 2,
          attrRect.top + attrRect.height / 2,
        );
        return {
          left: rect.left,
          right: rect.right,
          top: rect.top,
          bottom: rect.bottom,
          fieldLeft: fieldRect.left,
          fieldRight: fieldRect.right,
          fieldBottom: fieldRect.bottom,
          optionCount: options.length,
          covered,
          clipped,
          attr: {
            covered: attrHit === null || !attr.contains(attrHit),
            top: attrRect.top,
            bottom: attrRect.bottom,
            left: attrRect.left,
            right: attrRect.right,
          },
          viewport: { width: innerWidth, height: innerHeight },
        };
      });
      expect(geometry, "the list and its containers exist").not.toBeNull();
      if (geometry === null) return;
      expect(geometry.optionCount).toBe(4);
      expect(geometry.covered, "no option is covered by the sheet, the tab bar or the map").toBe(0);
      expect(geometry.clipped, "no ancestor clips the list").toEqual([]);
      expect(geometry.top).toBeGreaterThanOrEqual(geometry.fieldBottom - 1);
      expect(geometry.left).toBeGreaterThanOrEqual(0);
      expect(geometry.right).toBeLessThanOrEqual(geometry.viewport.width);
      expect(geometry.bottom).toBeLessThanOrEqual(geometry.viewport.height);
      expect(Math.abs(geometry.left - geometry.fieldLeft)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(geometry.right - geometry.fieldRight)).toBeLessThanOrEqual(1.5);
      expect(geometry.attr.covered, "the attribution is not covered").toBe(false);
      expect(geometry.attr.top, "the attribution follows the list").toBeGreaterThanOrEqual(
        geometry.bottom - 0.5,
      );
      expect(geometry.attr.left).toBeGreaterThanOrEqual(0);
      expect(geometry.attr.right).toBeLessThanOrEqual(geometry.viewport.width);
      expect(geometry.attr.bottom, "the attribution is on screen").toBeLessThanOrEqual(
        geometry.viewport.height,
      );
      // Choosing an option with the pointer selects it.
      await placeOptions(page).first().click();
      await expect(heading(page, "Uttara North")).toBeFocused();
      expect(await snap(page)).toBe("peek");
    });
  }
});

// Every test ends with axe on the page it leaves open, which covers these states in light; here they are read in dark.
// One test per connection state: more scans in one test take hosted WebKit too close to the time limit.
for (const size of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  const scan = async (page: Page, name: string): Promise<void> => {
    const violations = (await axeBuilder(page).analyze()).violations.map((v) => v.id);
    expect(violations, `${name} at ${size.width}`).toEqual([]);
  };

  test(`The idle field, the open list and an active place pass axe in dark at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const stub = await open(page, {}, "dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const field = placeSearch(page);
    await scan(page, "idle field");
    await field.fill("mir");
    await stub.loaded();
    await expect(placeOptions(page)).toHaveCount(2);
    await scan(page, "open list with places and the attribution row");
    await field.fill("Nowhere Town");
    await expect(placeOptions(page).first()).toBeVisible();
    await field.press("ArrowDown");
    await expect(field).toHaveAttribute("aria-activedescendant", /.+/u);
  });

  test(`The offline notice, the empty state and the list with the notice pass axe in dark at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await noConnection(page);
    await open(page, {}, "dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.getByText(NO_CONNECTION)).toBeVisible();
    await scan(page, "offline notice");
    await placeSearch(page).fill("Nowhere Town");
    await expect(page.locator(".empty")).toBeVisible();
    await scan(page, "empty state with the notice");
    await placeSearch(page).fill("mir");
    await expect(stationOptions(page)).toHaveCount(2);
    await expect(page.getByText(NO_CONNECTION)).toBeVisible();
  });
}

test("Close drops the place's directions, its walk and its marks, and focus returns to the empty field", async ({
  page,
}) => {
  await open(page);
  await searchForPlace(page, "motijheel");
  await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeFocused();
  await expect(page.locator(".gmap svg.map__marks polyline.map__walk")).toHaveCount(1);
  await page.getByRole("button", { name: "Close directions" }).click();
  await expect(placeSearch(page)).toBeFocused();
  await expect(placeSearch(page)).toHaveValue("");
  await expect(page.locator(".result")).toHaveCount(0);
  await expect(page.getByText("Other stations nearby")).toHaveCount(0);
  await expect(page.locator(".gmap svg.map__marks polyline.map__walk")).toHaveCount(0);
  await expect(page.locator(".gmap svg.map__marks circle.map__place")).toHaveCount(0);
  // A search with no match afterwards shows its message alone, with no stale result beside it.
  await placeSearch(page).fill("zq");
  await expect(page.locator(".empty")).toBeVisible();
  await expect(page.locator(".result")).toHaveCount(0);
});
