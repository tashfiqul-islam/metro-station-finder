import type { Page, Request } from "@playwright/test";

import { DHAKA_AREA } from "../packages/core/src/geo/dhaka-area.ts";
import { isRecord } from "../scripts/lib/guards";
import {
  GOOGLE_HOSTS,
  animationsSettled,
  emulateMedia,
  expect,
  mediaMatches,
  screenReady,
  test,
} from "./fixtures";
import { MAPS_SCRIPT, installMapsStub, placeOptions, placeQuery, placeSearch } from "./maps-stub";
import type { MapRecord, MapsStub, StubOptions } from "./maps-stub";

/**
 * The Google base map under our own marks. The stub records each `Map` made, its options and its `setOptions` calls;
 * how Google itself draws our styles can only be checked by hand.
 */

const mapSvg = (page: Page) => page.locator(".line-map svg.map");
const gmap = (page: Page) => page.locator(".gmap");
const toggle = (page: Page) => page.getByRole("button", { name: /^Theme: /u });

/**
 * Moves the theme one step while the base map shows: with the header's theme button, or on a phone, where Nearby has no
 * header controls, with Settings' Theme choice and back.
 */
async function switchTheme(page: Page, to: "Dark" | "System"): Promise<void> {
  if (await toggle(page).isVisible()) {
    await toggle(page).click();
    return;
  }
  const nav = page.getByRole("navigation", { name: "Sections" });
  await nav.getByRole("link", { name: "Settings", exact: true }).click();
  await page
    .getByRole("group", { name: "Theme", exact: true })
    .locator("label")
    .filter({ has: page.getByRole("radio", { name: to, exact: true }) })
    .click();
  await nav.getByRole("link", { name: "Nearby", exact: true }).click();
}

async function open(page: Page, options: StubOptions = {}, path = "/"): Promise<MapsStub> {
  const stub = await installMapsStub(page, options);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(mapSvg(page)).toBeVisible();
  return stub;
}

/** The schematic is drawn: its own background, no overlay class. */
async function expectSchematic(page: Page): Promise<void> {
  await expect(page.locator(".map__bg")).toHaveCount(1);
  await expect(mapSvg(page)).not.toHaveClass(/map--overlay/u);
}

/** The marks are the overlay over a painted base map. */
async function expectOverlay(page: Page): Promise<void> {
  await expect(mapSvg(page)).toHaveClass(/map--overlay/u);
  await expect(gmap(page)).toHaveAttribute("data-ready", "");
  await expect(page.locator(".map__bg")).toHaveCount(0);
}

/** Each colour of a map in the stub, keyed by `featureType|elementType`. */
function coloursOf(styles: unknown): Record<string, string> {
  if (!Array.isArray(styles)) throw new Error("the map was made with no styles array");
  const out: Record<string, string> = {};
  for (const rule of styles) {
    if (!isRecord(rule) || !Array.isArray(rule["stylers"])) throw new Error("a malformed rule");
    for (const styler of rule["stylers"])
      if (isRecord(styler) && typeof styler["color"] === "string")
        out[`${String(rule["featureType"])}|${String(rule["elementType"])}`] = styler["color"];
  }
  return out;
}

/** Live values of map tokens in the page, as `getComputedStyle` gives them. */
const liveTokens = (page: Page, names: readonly string[]) =>
  page.evaluate(
    (list) =>
      list.map((name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()),
    names,
  );

/** A sample of the styled features, and the token each must carry. */
const SAMPLE = [
  ["all|geometry", "--color-map-bg"],
  ["all|labels.text.stroke", "--color-map-label-stroke"],
  ["landscape.man_made|geometry.fill", "--color-map-land-built"],
  ["landscape.natural|geometry.fill", "--color-map-land-natural"],
  ["administrative|geometry.stroke", "--color-map-boundary"],
  ["administrative.locality|labels.text.fill", "--color-map-locality"],
  ["road.highway|geometry.fill", "--color-map-highway"],
  ["road.highway|geometry.stroke", "--color-map-highway-edge"],
  ["road.local|geometry.fill", "--color-map-road-local"],
  ["water|geometry.fill", "--color-map-water"],
] as const;

async function expectStylesMatchTokens(page: Page, styles: unknown): Promise<void> {
  const colours = coloursOf(styles);
  const values = await liveTokens(
    page,
    SAMPLE.map(([, token]) => token),
  );
  expect(Object.keys(colours)).toHaveLength(20);
  for (const [index, [rule, token]] of SAMPLE.entries()) {
    // The built stylesheet is minified (`#fff`); Google gets the full `#rrggbb` form.
    const value = (values[index] ?? "").toLowerCase();
    const full = value.length === 4 ? `#${value.slice(1).replaceAll(/./gu, "$&$&")}` : value;
    expect(full, token).toMatch(/^#[0-9a-f]{6}$/u);
    expect(colours[rule], rule).toBe(full);
  }
}

/**
 * The colour that shows through the seams between Google's tiles is the first painted background from Google's frame up
 * to `.gmap`. It must be the shown theme's `--color-map-bg`, after a theme switch too.
 */
async function expectSeamsMatchToken(page: Page): Promise<void> {
  const [value] = await liveTokens(page, ["--color-map-bg"]);
  const hex = (value ?? "").toLowerCase();
  const full = hex.length === 4 ? `#${hex.slice(1).replaceAll(/./gu, "$&$&")}` : hex;
  expect(full).toMatch(/^#[0-9a-f]{6}$/u);
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(full.slice(at, at + 2), 16));
  await expect
    .poll(() =>
      page.evaluate(() => {
        let node = document.querySelector(".gmap .stub-gm-style");
        while (node !== null) {
          const colour = getComputedStyle(node).backgroundColor;
          if (colour !== "rgba(0, 0, 0, 0)" && colour !== "transparent") return colour;
          if (node.classList.contains("gmap")) return "none";
          node = node.parentElement;
        }
        return "no frame";
      }),
    )
    .toBe(`rgb(${String(r)}, ${String(g)}, ${String(b)})`);
}

const onlyMap = async (stub: MapsStub): Promise<MapRecord> => {
  const { maps } = await stub.calls();
  expect(maps).toHaveLength(1);
  const [map] = maps;
  if (map === undefined) throw new Error("no map");
  return map;
};

test("The app opens on the schematic and loads one map by itself, shown only once Google has painted", async ({
  page,
}) => {
  const script = page.waitForRequest(MAPS_SCRIPT);
  const stub = await open(page, { holdScript: true, holdIdle: true });
  await script;
  await expectSchematic(page);
  stub.releaseScript();
  await expect.poll(async () => (await stub.calls()).maps.length).toBe(1);
  const map = await onlyMap(stub);
  expect(map.options).not.toHaveProperty("mapId");
  expect(map.options["colorScheme"]).toBe("LIGHT");
  expect(map.options["keyboardShortcuts"]).toBe(false);
  await expectStylesMatchTokens(page, map.options["styles"]);
  // Made, but Google has not painted: the schematic stays.
  await expectSchematic(page);
  await expect(gmap(page)).not.toHaveAttribute("data-ready");
  await stub.releaseIdle();
  await expectOverlay(page);
  await expect(page.locator(".map__pin")).toHaveCount(16);
  // Using the search field asks for no second script or map.
  await placeSearch(page).focus();
  await expect
    .poll(async () => (await stub.calls()).librariesImported.toSorted())
    .toEqual(["maps", "places", "routes"]);
  expect((await stub.calls()).scriptUrls).toHaveLength(1);
  expect((await stub.calls()).maps).toHaveLength(1);
  expect(stub.blocked).toEqual([]);
});

/** Drags the map by 30 px, as a user does. */
async function dragMap(page: Page): Promise<void> {
  const box = await mapSvg(page).boundingBox();
  if (box === null) throw new Error("the map has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 3);
  await page.mouse.up();
}

/** One request the page started towards Google, with when the test saw it. */
interface MapsLoad {
  readonly url: string;
  readonly at: number;
}

/**
 * Every request towards Google from the page's start. A test checks it at its end, so a load that starts late is still
 * caught. Our own Maps chunk does not count: the home page's HTML preloads it, and it asks Google for nothing itself.
 */
function watchMapsLoads(page: Page): MapsLoad[] {
  const seen: MapsLoad[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (GOOGLE_HOSTS.test(url)) seen.push({ url, at: Date.now() });
  });
  return seen;
}

/** No load started before `control`, and the control itself did load. */
function expectNoLoadBefore(loads: readonly MapsLoad[], control: number): void {
  expect(loads.filter((load) => load.at < control).map((load) => load.url)).toEqual([]);
  expect(loads.length).toBeGreaterThan(0);
}

test("The map on Settings loads nothing from Google when used", async ({ page }) => {
  const stub = await open(page, {}, "/settings");
  await mapSvg(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("+");
  await expectSchematic(page);
  expect((await stub.calls()).scriptUrls).toEqual([]);
  expect(stub.blocked).toEqual([]);
});

test("A base map loaded on Nearby stays the same map on another screen", async ({ page }) => {
  const stub = await open(page);
  await expectOverlay(page);
  await page.getByRole("link", { name: "Settings" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expectOverlay(page);
  expect((await stub.calls()).maps).toHaveLength(1);
  expect((await stub.calls()).scriptUrls).toHaveLength(1);
});

test("The theme button restyles the same map with new styles only", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("msf:v1:theme", "light"));
  const stub = await open(page);
  await expectOverlay(page);
  expect((await onlyMap(stub)).setOptions).toEqual([]);
  await switchTheme(page, "Dark");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(async () => (await onlyMap(stub)).setOptions.length).toBe(1);
  const map = await onlyMap(stub);
  expect(map.options["colorScheme"]).toBe("LIGHT");
  const [dark] = map.setOptions;
  expect(Object.keys(dark ?? {})).toEqual(["styles"]);
  await expectStylesMatchTokens(page, dark?.["styles"]);
  await expectSeamsMatchToken(page);
  expect((await stub.calls()).scriptUrls).toHaveLength(1);
});

test("Under System an OS change to dark restyles the same map", async ({ page }) => {
  // Before the visit: in Firefox the helper first opens another page to keep the emulation.
  await emulateMedia(page, { colorScheme: "light" });
  const stub = await open(page);
  await expectOverlay(page);
  await page.emulateMedia({ colorScheme: "dark" });
  expect(await mediaMatches(page, "(prefers-color-scheme: dark)")).toBe(true);
  await expect.poll(async () => (await onlyMap(stub)).setOptions.length).toBe(1);
  await expectStylesMatchTokens(page, (await onlyMap(stub)).setOptions[0]?.["styles"]);
  await expectSeamsMatchToken(page);
  expect((await stub.calls()).maps).toHaveLength(1);
});

test("A map made in dark has the dark scheme and colours, and follows a later switch", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("msf:v1:theme", "dark"));
  const stub = await open(page);
  await expectOverlay(page);
  const map = await onlyMap(stub);
  expect(map.options["colorScheme"]).toBe("DARK");
  await expectStylesMatchTokens(page, map.options["styles"]);
  await expectSeamsMatchToken(page);
  // Dark cycles to System, which is light here.
  await page.emulateMedia({ colorScheme: "light" });
  await switchTheme(page, "System");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  await expect.poll(async () => (await onlyMap(stub)).setOptions.length).toBe(1);
  await expectSeamsMatchToken(page);
});

test.describe("failures fall back to the schematic", () => {
  test.use({ allowedConsoleError: /Failed to load resource|ERR_FAILED/u });

  test("A script that fails leaves the schematic, and a later interaction does not retry it", async ({
    page,
  }) => {
    const script = page.waitForRequest(MAPS_SCRIPT);
    const stub = await open(page, { scriptFails: true });
    await script;
    await expect.poll(async () => (await stub.calls()).scriptUrls.length).toBe(1);
    await page.locator("body").click({ position: { x: 1, y: 1 } });
    await placeSearch(page).focus();
    await mapSvg(page).focus();
    await page.keyboard.press("ArrowLeft");
    await expectSchematic(page);
    await expect(gmap(page)).toHaveCount(0);
    expect((await stub.calls()).scriptUrls).toHaveLength(1);
    await expect(page.getByText("key=abc")).toHaveCount(0);
  });
});

test("A map that Google cannot build leaves the schematic, with nothing of the error shown", async ({
  page,
}) => {
  const stub = await open(page, { mapThrows: true });
  await placeSearch(page).focus();
  await stub.loaded();
  await expect.poll(async () => (await stub.calls()).librariesImported.length).toBe(3);
  await expectSchematic(page);
  await expect(gmap(page)).toHaveCount(0);
  await expect(page.getByText("key=abc")).toHaveCount(0);
  expect((await stub.calls()).maps).toEqual([]);
});

/** Makes the browser report itself offline from the page's start, until `goOnline`. */
async function startOffline(page: Page): Promise<void> {
  // Only `navigator.onLine` and the "online" event are the test's: the network stays up for the page's own files.
  await page.addInitScript(() => {
    let online = false;
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => online,
    });
    Reflect.set(window, "__metroGoOnline", () => {
      online = true;
      window.dispatchEvent(new Event("online"));
    });
  });
}

/** Reports the connection back, as the browser would. */
async function goOnline(page: Page): Promise<void> {
  await page.evaluate(() => {
    const report: unknown = Reflect.get(window, "__metroGoOnline");
    if (typeof report === "function") Reflect.apply(report, undefined, []);
  });
}

test("Opened offline nothing loads, even on an interaction, and the connection back loads the map", async ({
  page,
}) => {
  await startOffline(page);
  const loads = watchMapsLoads(page);
  const stub = await open(page);
  await expectSchematic(page);
  await dragMap(page);
  await expectSchematic(page);
  expect(loads).toEqual([]);
  const control = Date.now();
  await goOnline(page);
  await expectOverlay(page);
  expect((await stub.calls()).scriptUrls).toHaveLength(1);
  expect(stub.blocked).toEqual([]);
  expectNoLoadBefore(loads, control);
});

test("Opened offline, a rider on Route and fare when the connection returns loads nothing from Google", async ({
  page,
}) => {
  await startOffline(page);
  const loads = watchMapsLoads(page);
  await open(page);
  await page.getByRole("link", { name: "Fare", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  await goOnline(page);
  await dragMap(page);
  await expectSchematic(page);
  // Control: back on Nearby, the map loads.
  const control = Date.now();
  await page.getByRole("link", { name: "Nearby", exact: true }).click();
  await expectOverlay(page);
  expectNoLoadBefore(loads, control);
});

test("On Data Saver the map waits for Show Google map", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "connection", {
      configurable: true,
      value: { saveData: true },
    });
  });
  const loads = watchMapsLoads(page);
  const stub = await open(page);
  const offer = page.getByRole("button", { name: "Show Google map", exact: true });
  await expect(offer).toBeVisible();
  await expectSchematic(page);
  expect((await stub.calls()).scriptUrls).toEqual([]);
  const control = Date.now();
  await offer.click();
  await expectOverlay(page);
  await expect(offer).toHaveCount(0);
  expectNoLoadBefore(loads, control);
});

test("When Google refuses the map, the schematic returns and stations and fares still work", async ({
  page,
}) => {
  const stub = await open(page);
  await expectOverlay(page);
  // Google calls gm_authFailure when it refuses the key.
  await stub.failAuth();
  await expectSchematic(page);
  await expect(gmap(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Show Google map" })).toHaveCount(0);
  await mapSvg(page).focus();
  await page.keyboard.press("ArrowLeft");
  await placeSearch(page).fill("farm");
  await placeSearch(page).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Farmgate" })).toBeFocused();
  await page
    .getByRole("navigation", { name: "Sections" })
    .getByRole("link", { name: "Fare" })
    .click();
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  await expectSchematic(page);
  expect((await stub.calls()).maps).toHaveLength(1);
  expect((await stub.calls()).scriptUrls).toHaveLength(1);
});

test("A visit to Route and fare alone starts no request towards Google, even when its map is used", async ({
  page,
}) => {
  const loads = watchMapsLoads(page);
  const google: string[] = [];
  let started = 0;
  const inFlight = new Set<Request>();
  page.on("request", (request) => {
    started += 1;
    inFlight.add(request);
    if (/(^|\.)(google|googleapis|gstatic)\.com$/u.test(new URL(request.url()).hostname))
      google.push(new URL(request.url()).host);
  });
  page.on("requestfinished", (request) => inFlight.delete(request));
  page.on("requestfailed", (request) => inFlight.delete(request));
  const stub = await open(page, {}, "/fare?from=mirpur-11&to=shahbagh");
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  await page.getByRole("button", { name: "Swap stations" }).click();
  await page.getByRole("button", { name: "From: Shahbag", exact: true }).click();
  await page.keyboard.type("far");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "From: Farmgate", exact: true })).toBeVisible();
  // Every way to use the map: a drag, the wheel, its keys and a button.
  await dragMap(page);
  const box = await mapSvg(page).boundingBox();
  if (box === null) throw new Error("the map has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3);
  await page.mouse.wheel(0, -200);
  await mapSvg(page).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("+");
  await page.getByRole("button", { name: "Show whole line" }).click();
  await expect(
    page.getByRole("heading", { level: 2, name: "Stations on this trip" }),
  ).toBeVisible();
  // Then a quiet window: three checks 250 ms apart with nothing in flight and no new request, so a late load is seen.
  let seen = started;
  let quiet = 0;
  await expect
    .poll(
      () => {
        quiet = inFlight.size === 0 && started === seen ? quiet + 1 : 0;
        seen = started;
        return quiet;
      },
      { intervals: [250], timeout: 10_000 },
    )
    .toBeGreaterThanOrEqual(3);
  expect(loads.map((load) => load.url)).toEqual([]);
  expect(google).toEqual([]);
  expect((await stub.calls()).scriptUrls).toEqual([]);
  expect(stub.blocked).toEqual([]);
  await expectSchematic(page);
  await expect(gmap(page)).toHaveCount(0);
});

test("Station detail asks Google nothing, even when its map is used, and Nearby then loads the map", async ({
  page,
}) => {
  const loads = watchMapsLoads(page);
  const stub = await open(page, {}, "/station/farmgate");
  await expect(
    page.getByRole("heading", { level: 1, name: "Farmgate", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("group", { name: "Position on the line", exact: true })
    .getByRole("link", { name: "Karwan Bazar" })
    .click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Karwan Bazar", exact: true }),
  ).toBeVisible();
  await dragMap(page);
  await mapSvg(page).focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("-");
  expect((await stub.calls()).scriptUrls).toEqual([]);
  expect(stub.blocked).toEqual([]);
  await expectSchematic(page);
  await expect(gmap(page)).toHaveCount(0);
  // On Nearby the map loads, once.
  const control = Date.now();
  await page.getByRole("link", { name: "Nearby" }).click();
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  await expectOverlay(page);
  expect((await stub.calls()).scriptUrls).toHaveLength(1);
  expectNoLoadBefore(loads, control);
});

test("Over the base map, Show on map moves focus to the map", async ({ page }) => {
  await open(page);
  const field = placeSearch(page);
  await field.fill("Farmgate");
  await field.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Farmgate" })).toBeFocused();
  await expectOverlay(page);
  await page.getByRole("button", { name: "Show on map" }).click();
  await expect(mapSvg(page)).toBeFocused();
});

/** Whether Tab, from the top of the page, lands inside the base map within `presses` presses. */
async function tabReachesBaseMap(page: Page, presses: number): Promise<boolean> {
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  for (let press = 0; press < presses; press += 1) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(() => (document.activeElement?.closest(".gmap") ?? null) !== null))
      return true;
  }
  return false;
}

test("Until the marks have Google's overlay pane, the base map stays under the schematic and takes no focus", async ({
  page,
}) => {
  const stub = await open(page, { holdOverlay: true, focusableMap: true });
  // Google has painted, but its overlay has no pane yet: the svg is still the schematic, not the overlay.
  await expect(gmap(page)).toHaveAttribute("data-ready", "");
  await expectSchematic(page);
  // 40 presses pass every control of the page more than once.
  expect(await tabReachesBaseMap(page, 40), "Tab reaches the hidden base map").toBe(false);
  await mapSvg(page).focus();
  // The focused map must not be covered by the base map (WCAG 2.4.11).
  const onTop = await mapSvg(page).evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 4);
    return hit !== null && svg.contains(hit);
  });
  expect(onTop, "the focused schematic is not covered by the base map").toBe(true);
  await stub.releaseOverlay();
  await expectOverlay(page);
  expect(await tabReachesBaseMap(page, 40), "Tab reaches the shown base map").toBe(true);
});

/** `TILES_WATCHDOG_MS` in `apps/web/src/adapters/maps/base-map.ts`. */
const TILES_WATCHDOG_MS = 20_000;
const SEARCH_NOTICE = "Place search is unavailable right now. Station names still work.";

test("The base map fills its slot, though Google writes an inline position on its element", async ({
  page,
}) => {
  await open(page);
  await expectOverlay(page);
  const slot = await gmap(page).evaluate((element) => {
    const box = element.getBoundingClientRect();
    return {
      box: { top: box.top, right: box.right, width: box.width, height: box.height },
      // The height the stylesheet gives the slot: the viewport above its bottom inset (the sheet on phones).
      expected: window.innerHeight - Number.parseFloat(getComputedStyle(element).bottom),
      viewport: document.documentElement.clientWidth,
    };
  });
  expect(slot.box.height, "the base map has no height").toBeGreaterThan(0);
  expect(slot.box.width).toBeGreaterThan(0);
  expect(slot.box.top).toBe(0);
  expect(slot.box.right).toBeCloseTo(slot.viewport, 0);
  expect(slot.box.height).toBeCloseTo(slot.expected, 0);
  // What Google draws fills the slot, and the line drawn in its overlay pane lies inside it.
  const drawn = await page.locator(".gmap .stub-gm-style").boundingBox();
  expect(drawn?.height).toBeCloseTo(slot.box.height, 0);
  expect(drawn?.width).toBeCloseTo(slot.box.width, 0);
  const line = await page.locator(".gmap svg.map__marks .map__line").first().boundingBox();
  expect(line).not.toBeNull();
  const lineBottom = (line?.y ?? 0) + (line?.height ?? 0);
  expect(lineBottom, "the line lies above the base map").toBeGreaterThan(slot.box.top);
  expect(line?.y ?? Infinity, "the line lies below the base map").toBeLessThan(
    slot.box.top + slot.box.height,
  );
});

test("With every tile blocked the schematic stays drawn, and only the base map is dropped after the wait", async ({
  page,
}) => {
  await page.clock.install();
  const stub = await open(page, { blockTiles: true });
  await expect.poll(async () => (await stub.calls()).maps.length).toBe(1);
  // Google reported idle but drew no tile.
  await stub.idled();
  await expectSchematic(page);
  await expect(mapSvg(page).locator(".map__line")).toBeVisible();
  await expect(gmap(page)).not.toHaveAttribute("data-ready");
  await expect(gmap(page)).toBeHidden();
  await page.clock.runFor(TILES_WATCHDOG_MS);
  // Place search still answers, with no notice.
  await expect(gmap(page)).toHaveCount(0);
  await expectSchematic(page);
  await expect(mapSvg(page).locator(".map__line")).toBeVisible();
  await expectPlaceSearchWorks(page, stub);
});

/** A place query lists the stub's place, and no unavailable notice shows. */
async function expectPlaceSearchWorks(page: Page, stub: MapsStub): Promise<void> {
  const asked = (await stub.calls()).autocomplete.length;
  await placeSearch(page).fill(placeQuery("uttara"));
  await stub.loaded();
  await expect(placeOptions(page).first()).toBeVisible();
  expect((await stub.calls()).autocomplete.length).toBeGreaterThan(asked);
  await expect(page.getByText(SEARCH_NOTICE)).toHaveCount(0);
}

test("While the base map has no height the schematic shows and search works, and the map returns once taller", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stub = await open(page);
  await expectOverlay(page);
  // A picked station brings a peeking sheet.
  await placeSearch(page).fill("farm");
  await placeSearch(page).press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: "Farmgate" })).toBeVisible();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
  // 340 px tall: the search card above and the peeking sheet below leave nothing of the base map between them.
  await page.setViewportSize({ width: 390, height: 340 });
  await expect.poll(async () => (await gmap(page).boundingBox())?.height ?? -1).toBe(0);
  await expectSchematic(page);
  await expect(mapSvg(page).locator(".map__line")).toHaveCount(1);
  await expectPlaceSearchWorks(page, stub);
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 390, height: 844 });
  await expectOverlay(page);
  expect((await gmap(page).boundingBox())?.height ?? 0).toBeGreaterThan(0);
  expect((await stub.calls()).maps).toHaveLength(1);
});

test("The marks sit in Google's overlay pane and move with it before any redraw", async ({
  page,
}) => {
  // Pinned, so this does not depend on the browser's default.
  await emulateMedia(page, { reducedMotion: "no-preference" });
  const stub = await open(page);
  expect(await mediaMatches(page, "(prefers-reduced-motion: no-preference)")).toBe(true);
  await expectOverlay(page);
  const pins = page.locator(".gmap svg.map__marks circle.map__pin");
  await expect(pins).toHaveCount(16);
  const before = await pins.first().boundingBox();
  // ArrowRight pans Google's camera by 60 px; the stub moves the pane as Google does, with no draw().
  await mapSvg(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => ((await pins.first().boundingBox())?.x ?? 0) - (before?.x ?? 0))
    .toBeCloseTo(-60, 0);
  await page.keyboard.press("0");
  await expect
    .poll(async () => (await stub.calls()).camera)
    .toEqual(["fitBounds", "panBy", "fitBounds"]);
});

for (const width of [390, 1280]) {
  test(`Google's logo and terms are not covered by our panels at ${String(width)} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    await expectOverlay(page);
    const uncovered = async (): Promise<void> => {
      for (const mark of await page.locator(".stub-attribution").all()) {
        const box = await mark.boundingBox();
        if (box === null) throw new Error("an attribution mark has no box");
        const hit = await page.evaluate(
          ({ x, y }) => document.elementFromPoint(x, y)?.className ?? "",
          { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        );
        expect(hit, (await mark.textContent()) ?? "attribution").toContain("stub-attribution");
      }
    };
    await uncovered();
    if (width === 390) {
      // With a sheet too: a picked station brings one, peeking.
      await placeSearch(page).fill("farm");
      await placeSearch(page).press("Enter");
      await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
      // The sheet slides down; the check reads its resting place.
      await animationsSettled(page);
      await uncovered();
    }
  });
}

test("Under reduced motion the map keys move Google's camera at once, never with panBy or fitBounds", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  const stub = await open(page);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  await expectOverlay(page);
  const pin = page.locator(".gmap svg.map__marks circle.map__pin").first();
  const before = await pin.boundingBox();
  await mapSvg(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(async () => ((await pin.boundingBox())?.x ?? 0) - (before?.x ?? 0))
    .toBeCloseTo(-60, 0);
  expect((await stub.calls()).camera).toEqual(["fitBounds", "moveCamera"]);
  // Show whole line moves it at once too.
  await page.keyboard.press("0");
  await expect
    .poll(async () => (await stub.calls()).camera)
    .toEqual(["fitBounds", "moveCamera", "moveCamera"]);
});

test("The map is restricted to the Dhaka area, and panning past its edge stops there", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "no-preference" });
  const stub = await open(page);
  await expectOverlay(page);
  const { north, south, east, west } = DHAKA_AREA;
  expect((await onlyMap(stub)).options["restriction"]).toEqual({
    latLngBounds: {
      north: north + 0.05,
      south: south - 0.05,
      east: east + 0.05,
      west: west - 0.05,
    },
    strictBounds: false,
  });
  const pin = page.locator(".gmap svg.map__marks circle.map__pin").first();
  const pinX = async (): Promise<number> => (await pin.boundingBox())?.x ?? Number.NaN;
  await mapSvg(page).focus();
  // Each key pans 60 px, 0.012 degrees in the stub: 20 presses would carry the centre past the east edge.
  for (let press = 0; press < 20; press += 1) await page.keyboard.press("ArrowRight");
  const stopped = await pinX();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  expect(await pinX()).toBe(stopped);
  // The keys still work inside the box: back west, the marks move again.
  await page.keyboard.press("ArrowLeft");
  await expect.poll(pinX).toBeCloseTo(stopped + 60, 0);
});

test("In forced colours the marks over the base map stay drawn", async ({ page }) => {
  await emulateMedia(page, { forcedColors: "active" });
  await open(page);
  expect(await mediaMatches(page, "(forced-colors: active)")).toBe(true);
  await expectOverlay(page);
  await expect(page.locator(".gmap svg.map__marks circle.map__pin")).toHaveCount(16);
  await expect(page.locator(".gmap svg.map__marks circle.map__pin").first()).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`The dark base map leaves one map stop, its keys and the station list at ${String(width)} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => localStorage.setItem("msf:v1:theme", "dark"));
    await open(page);
    await expectOverlay(page);
    const svg = mapSvg(page);
    await expect(svg).toHaveAttribute("role", "application");
    await expect(svg).toHaveAttribute("tabindex", "0");
    await expect(page.getByRole("list", { name: /stations/iu })).toBeAttached();
    await expect(page.locator(".line-map g[tabindex]")).toHaveCount(0);
    // The overlay takes no pointer events: drags and the wheel reach Google.
    expect(await svg.evaluate((element) => getComputedStyle(element).pointerEvents)).toBe("none");
    if (width === 1280) {
      await svg.focus();
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("0");
      await expect(svg).toBeFocused();
    }
  });
}
