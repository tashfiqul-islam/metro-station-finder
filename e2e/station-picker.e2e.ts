import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { baselineDataset } from "../packages/core/src/stations/dataset.ts";
import {
  axeBuilder,
  emulateMedia,
  expect,
  mediaMatches,
  mapReady,
  screenReady,
  test,
} from "./fixtures";
import { linksAreTabbable } from "./keyboard";
import { installMapsStub } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/**
 * METRO-112: station search and the station result (local data), in the real build with the enforced CSP. A pick
 * has no user position, so it must show no distance or walk. Since METRO-163 the field is the one search field
 * over stations and places; this spec is about the stations, so the stub answers every places query with nothing
 * (`emptySuggestions`) and `place-search.e2e.ts` covers the places.
 */
const MAP_NAME = "Schematic map of MRT Line 6";

async function open(page: Page, saved?: "light" | "dark"): Promise<MapsStub> {
  if (saved !== undefined) {
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), saved);
  }
  // The field's focus loads the stub (planning#197); its map never reports idle, so the schematic under test stays.
  const stub = await installMapsStub(page, { emptySuggestions: true, holdIdle: true });
  await page.goto("/");
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(combo(page)).toBeVisible();
  return stub;
}

/**
 * A whole station name asks Places nothing (METRO-163): no Autocomplete request and no place details, read from what
 * the stub recorded, so the guarantee does not depend on the stub answering anything. The field's first focus loads
 * the Maps script once: ADR-0009 amendment 3 names that focus an interaction, which supersedes METRO-163's "a whole
 * station name asks Google nothing" for the script load (CTO ruling on planning#197, 2026-12-14). Nothing more is
 * asked of Google.
 *
 * planning#281: the absence means something only once the code that would ask is in the app's hands. The focus loads
 * the Maps adapter chunk and then the script, with no state the page shows, so this first waits until the page holds
 * all three libraries (`MapsStub.loaded`).
 */
async function expectNoGoogleAsked(stub: MapsStub): Promise<void> {
  await stub.loaded();
  await expect.poll(async () => (await stub.calls()).scriptUrls.length).toBe(1);
  const calls = await stub.calls();
  expect(calls.autocomplete).toEqual([]);
  expect(calls.fetchFields).toEqual([]);
  expect(calls.routes).toEqual([]);
}

const combo = (page: Page): Locator =>
  page.getByRole("combobox", { name: "Search a place or station" });
const popup = (page: Page): Locator => page.getByRole("listbox", { name: "Suggestions" });
const snap = (page: Page): Promise<string | null> => page.locator(".app").getAttribute("data-snap");

async function pick(page: Page, text: string): Promise<void> {
  await combo(page).fill(text);
  await combo(page).press("Enter");
}

/**
 * Waits for the finite animations to end. The popup rises in (opacity and a few pixels of offset), so a colour or
 * a box measured at once is measured halfway through it (Firefox did both in METRO-113's runs). The primary
 * button's ping loops forever, so an endless animation is not awaited.
 */
const animationsEnded = (page: Page): Promise<unknown> =>
  page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
        .map((a) => a.finished.catch(() => null)),
    ),
  );

// planning#160 (ticket-specified update in the style of METRO-122, not a loosening; CTO ruling 2026-12-13): the
// offline chip is a status, not a claim (handoff rev 10, "Offline chip": "`.offline-chip` reads "Offline" with
// the `wifi-off` icon. It shows whenever `navigator.onLine` is false and disappears on the `online` event."), and
// an event name is not a claim either. So, and only so: references to the chip's chunk file name are stripped
// before the scan (they are in `sw.js` and the entry); the online module's chunk may name the `offline` event
// in its add and remove listener calls; the chip's chunk may hold the exact text "Offline" and its own class
// name. Any other word around them ("Offline mode", "works offline") still fails, in those chunks too.
const CHIP_CHUNK_NAME = /OfflineChip-[A-Za-z0-9_-]+\.(js|css)/gu;
const read = (entry: { readonly parentPath: string; readonly name: string }): string =>
  readFileSync(join(entry.parentPath, entry.name), "utf8").replaceAll(CHIP_CHUNK_NAME, "");
const OFFLINE_EVENT = /(?:add|remove)EventListener\([`"']offline[`"']/gu;
const CHIP_TEXT = /[`"']Offline[`"']/gu;
const CHIP_CLASS = /[`"']offline-chip[`"']/gu;
const isOnlineChunk = (name: string) => /^online-[A-Za-z0-9_-]+\.js$/u.test(name);
const isChipChunk = (name: string) => /^OfflineChip-[A-Za-z0-9_-]+\.js$/u.test(name);

test.describe("station picker", () => {
  // The fixture runs axe when each test ends, and several tests end just after the popup rose in.
  test.afterEach(async ({ page }) => {
    await animationsEnded(page);
  });

  test("METRO-112 the combobox has its role, name, description and a closed popup at rest", async ({
    page,
  }) => {
    await open(page);
    const box = combo(page);
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await expect(box).toHaveAttribute("aria-autocomplete", "list");
    // METRO-163: the field has the handoff's hidden label and placeholder and no hint line, so no description.
    await expect(box).toHaveAccessibleDescription("");
    await expect(box).toHaveAttribute("placeholder", "Search a place or station");
    const controls = await box.getAttribute("aria-controls");
    expect(await page.locator(`#${controls}`).getAttribute("role")).toBe("listbox");
    await expect(page.getByRole("option")).toHaveCount(0);
  });

  test("METRO-124 one press on Clear station search empties the field while the list is open", async ({
    page,
  }) => {
    await open(page);
    await combo(page).fill("mir");
    await expect(combo(page)).toHaveAttribute("aria-expanded", "true");
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(combo(page)).toHaveValue("");
    await expect(combo(page)).toBeFocused();
    await expect(combo(page)).toHaveAttribute("aria-expanded", "false");
  });

  test("METRO-112 keys: ArrowDown and ArrowUp wrap, Enter picks, Escape twice clears, and the result heading takes focus", async ({
    page,
  }) => {
    await open(page);
    const box = combo(page);
    await box.fill("mir");
    await expect(box).toHaveAttribute("aria-expanded", "true");
    await expect(popup(page).getByRole("option")).toHaveCount(2);
    const first = popup(page).getByRole("option").first();
    await expect(box).toHaveAttribute(
      "aria-activedescendant",
      (await first.getAttribute("id")) ?? "",
    );
    await box.press("ArrowDown");
    await expect(popup(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    await box.press("ArrowDown");
    await expect(first).toHaveAttribute("aria-selected", "true");
    await box.press("ArrowUp");
    await expect(popup(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    await box.press("Escape");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await expect(box).toHaveValue("mir");
    await box.press("Escape");
    await expect(box).toHaveValue("");
    // METRO-163: empty text lists nothing, so the arrows have no list to open.
    await box.press("ArrowDown");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await box.fill("mir");
    await expect(popup(page).getByRole("option")).toHaveCount(2);
    await box.press("End");
    await expect(box).not.toHaveAttribute("aria-activedescendant", /.+/u);
    await box.press("ArrowDown");
    await box.press("Enter");
    const heading = page.getByRole("heading", { level: 2, name: "Mirpur 11" });
    await expect(heading).toBeFocused();
    await expect(heading).toHaveAttribute("tabindex", "-1");
  });

  test("METRO-112 a pick shows the station, the fare range, the footnote and the highlight on the map, and nothing about a walk", async ({
    page,
  }) => {
    const stub = await open(page);
    await pick(page, "Karwan Bazar");
    await expectNoGoogleAsked(stub);
    const result = page.getByRole("article");
    await expect(result.getByRole("heading", { level: 2, name: "Karwan Bazar" })).toBeFocused();
    await expect(result).toContainText("Stop 12 of 16");
    await expect(result).toContainText("Single fare from here");
    // planning#348 c2: one visible range with no space around the dash, and the spoken range beside it.
    await expect(result.locator(".ticket__amount [aria-hidden='true']")).toHaveText("৳20–৳80");
    await expect(result.getByText("20 taka to 80 taka", { exact: true })).toBeAttached();
    await expect(result).toContainText(
      "Fares as of: DTCA notice dated 8 September 2022; last checked 5 November 2026.",
    );
    const text = (await page.getByRole("main").innerText()).split("Station\n").slice(1).join("");
    for (const word of [
      /\bkm\b/iu,
      /\bmin\b/iu,
      /walk/iu,
      /distance/iu,
      /also nearby/iu,
      /pass/iu,
    ]) {
      expect(text).not.toMatch(word);
    }
    // The map highlights the station.
    await expect(page.locator("svg.map .map__pin--hl")).toHaveCount(1);
    await expect(
      page.getByRole("application", { name: MAP_NAME, exact: true }),
    ).toHaveAccessibleDescription(/Highlighted: Karwan Bazar\./u);
    // planning#355: the sheet settles at peek, so the map keeps most of the screen.
    expect(await snap(page)).toBe("peek");
  });

  test("METRO-112 the Directions link carries only the station's public coordinates", async ({
    page,
  }) => {
    const stub = await open(page);
    await pick(page, "motijheel");
    await expectNoGoogleAsked(stub);
    const link = page.getByRole("link", { name: /^Directions in Google Maps/u });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
    await expect(link).toContainText("(opens in a new tab)");
    const href = (await link.getAttribute("href")) ?? "";
    const url = new URL(href);
    expect(url.origin + url.pathname).toBe("https://www.google.com/maps/dir/");
    expect(new Set(url.searchParams.keys())).toEqual(new Set(["api", "destination", "travelmode"]));
    expect(url.searchParams.get("travelmode")).toBe("walking");
    // Motijheel's coordinate in the dataset; any other pair of numbers in the URL fails.
    expect(url.searchParams.get("destination")).toBe("23.728141,90.419341");
    expect(href.match(/-?\d+\.\d+/gu)).toHaveLength(2);
  });

  test("METRO-112 the one polite status announces the count and the no-match text, never the button", async ({
    page,
  }) => {
    await open(page);
    const status = page.locator(".search__feedback output, .empty output");
    await expect(status).toHaveText("");
    await combo(page).fill("mir");
    await expect(status).toHaveText("2 stations");
    await combo(page).fill("mirpur 11");
    await expect(status).toHaveText("1 station");
    await combo(page).fill("Sadarghat");
    await expect(status).toHaveText("No place or station matches that name.");
    await expect(status.getByRole("button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Browse all 16 stations" })).toBeVisible();
    await combo(page).fill("");
    await expect(status).toHaveText("");
  });

  test("METRO-112 no match: the message and Browse all stay reachable after the input loses focus", async ({
    page,
  }) => {
    await open(page);
    const box = combo(page);
    await box.fill("Sadarghat");
    await expect(page.getByText("No place or station matches that name.")).toBeVisible();
    await expect(box).toHaveAttribute("aria-expanded", "false");
    // Tab leaves the field for its Clear button, then reaches Browse all (the locate button inside the field is no
    // Tab stop, planning#301).
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Clear search" })).toBeFocused();
    await page.keyboard.press("Tab");
    const browse = page.getByRole("button", { name: "Browse all 16 stations" });
    await expect(browse).toBeFocused();
    await expect(page.getByText("No place or station matches that name.")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await expect(popup(page).getByRole("option")).toHaveCount(16);
  });

  test("planning#355 typing opens the list in the floating card, the suggestions visible, on top and scrolling within the list", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await open(page);
    await expect(page.locator(".app")).toHaveAttribute("data-sheet", "none");
    await combo(page).fill("a");
    await expect(page.locator(".app")).toHaveAttribute("data-sheet", "none");
    // Up to five stations are listed for typed text; "Browse all" lists the 16, which is what must scroll.
    await expect(popup(page).getByRole("option")).toHaveCount(5);
    await combo(page).fill("zz");
    await page.getByRole("button", { name: "Browse all 16 stations" }).click();
    const list = popup(page);
    await expect(list.getByRole("option")).toHaveCount(16);
    await animationsEnded(page);
    const viewport = page.viewportSize();
    const field = await combo(page).boundingBox();
    const box = await list.boundingBox();
    if (box === null || field === null || viewport === null) throw new Error("no layout");
    expect(box.y, "below the field").toBeGreaterThanOrEqual(field.y + field.height);
    expect(box.y + box.height, "inside the viewport").toBeLessThanOrEqual(viewport.height);
    // The list is the topmost thing at its own first option (nothing covers it), and it scrolls inside itself.
    const covered = await list.evaluate((node) => {
      const option = node.querySelector("[role=option]");
      const rect = option?.getBoundingClientRect();
      if (option === null || option === undefined || rect === undefined) return true;
      const top = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return !(top !== null && option.contains(top));
    });
    expect(covered).toBe(false);
    const scroll = await list.evaluate((node) => ({
      overflowY: getComputedStyle(node).overflowY,
      scrolls: node.scrollHeight > node.clientHeight,
    }));
    expect(scroll.overflowY).toBe("auto");
    expect(scroll.scrolls, "16 options do not fit the list").toBe(true);
    // ArrowUp wraps to the last option and brings it into the list.
    await combo(page).press("ArrowUp");
    const inside = await list.evaluate((node) => {
      const option = node.querySelector("[aria-selected=true]")?.getBoundingClientRect();
      const frame = node.getBoundingClientRect();
      return (
        option !== undefined && option.top >= frame.top - 1 && option.bottom <= frame.bottom + 1
      );
    });
    expect(inside).toBe(true);
    expect(await list.evaluate((node) => node.scrollTop)).toBeGreaterThan(0);
  });

  test("METRO-112 Show on map drops the sheet to peek and moves focus to the map", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const stub = await open(page);
    await pick(page, "farmgate");
    await expectNoGoogleAsked(stub);
    await page.getByRole("button", { name: "Show on map" }).click();
    expect(await snap(page)).toBe("peek");
    await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeFocused();
  });

  test("METRO-112 Tab reaches the Home link first, the picker after the location controls, and the map last", async ({
    page,
  }) => {
    await open(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    const stops: { region: string; name: string }[] = [];
    for (let press = 0; press < 30; press += 1) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const element = document.activeElement;
        if (!(element instanceof Element)) return { region: "none", name: "" };
        const region = element.closest(".app__map")
          ? "map"
          : element.closest("header")
            ? "header"
            : element.closest("main")
              ? "panel"
              : "other";
        return {
          region,
          name:
            element.getAttribute("aria-label") ||
            document.querySelector(`label[for="${element.id}"]`)?.textContent ||
            element.textContent ||
            "",
        };
      });
      stops.push(stop);
      if (stop.name === "Show whole line") break;
    }
    // Where this browser Tabs to links, the skip link comes first (planning#348 m10), then the Home link in the header.
    // planning#355: Nearby on a phone floats its search card in the header's place: no header stop there, and the
    // first stop after the skip link and the tabs is the card, in the panel.
    const phone = (page.viewportSize()?.width ?? 0) < 768;
    if (phone) {
      if (await linksAreTabbable(page)) expect(stops[0]?.name).toBe("Skip to content");
      expect(stops.map((stop) => stop.region)).not.toContain("header");
      expect(stops.find((stop) => stop.region !== "other")?.region).toBe("panel");
    } else if (await linksAreTabbable(page)) {
      expect(stops[0]?.name).toBe("Skip to content");
      expect(stops[1]?.region).toBe("header");
      expect(stops[1]?.name).toMatch(/home/iu);
    } else expect(stops[0]?.region).toBe("header");
    const names = stops.map((stop) => stop.name);
    // METRO-163: the one field comes first, then the page's Use my location. The field's own locate button is its
    // pointer twin and no Tab stop, so Tab meets "Use my location" once (planning#301).
    const picker = names.indexOf("Search a place or station");
    const locate = names.indexOf("Use my location");
    expect(picker, "search field").toBeGreaterThan(-1);
    expect(locate, "location button").toBeGreaterThan(picker);
    expect(
      names.filter((name) => name === "Use my location"),
      "one Use my location stop",
    ).toHaveLength(1);
    const firstMap = stops.findIndex((stop) => stop.region === "map");
    expect(firstMap).toBeGreaterThan(locate);
    expect(stops.slice(firstMap).map((stop) => stop.region)).toEqual(["map", "map", "map", "map"]);
  });

  for (const theme of ["light", "dark"] as const) {
    test(`METRO-112 the open list, the no-match state and the result pass axe in ${theme}`, async ({
      page,
    }) => {
      await open(page, theme);
      expect(await page.evaluate(() => document.documentElement.dataset["theme"])).toBe(theme);
      await combo(page).fill("mir");
      await expect(popup(page).getByRole("option")).toHaveCount(2);
      // The popup rises in (opacity); axe must not measure colours halfway through it.
      await animationsEnded(page);
      expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
      await combo(page).fill("Sadarghat");
      await expect(page.getByText("No place or station matches that name.")).toBeVisible();
      expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
      await pick(page, "shahbagh");
      await expect(page.getByRole("heading", { level: 2, name: "Shahbag" })).toBeFocused();
      expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
    });
  }

  test("METRO-112 reduced motion: the popup does not animate", async ({ page }) => {
    await emulateMedia(page, { reducedMotion: "reduce" });
    await open(page);
    expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
    await combo(page).fill("mir");
    const name = await popup(page).evaluate((node) => getComputedStyle(node).animationName);
    expect(name).toBe("none");
  });

  test("METRO-112 motion allowed: the popup animation exists (the control for the reduced-motion test)", async ({
    page,
  }) => {
    await emulateMedia(page, { reducedMotion: "no-preference" });
    await open(page);
    expect(await mediaMatches(page, "(prefers-reduced-motion: no-preference)")).toBe(true);
    await combo(page).fill("mir");
    const name = await popup(page).evaluate((node) => getComputedStyle(node).animationName);
    expect(name).not.toBe("none");
  });

  test("METRO-112 the picker and its result use no inline style", async ({ page }) => {
    await open(page);
    await pick(page, "Karwan Bazar");
    expect(await page.locator(".pick [style], .pick[style]").count()).toBe(0);
    // Google's map element (`.gmap`) writes inline styles through the CSSOM, as the stub does; ours never do.
    // Our own marks svg in Google's pane is still counted (planning#197).
    expect(
      await page
        .locator("[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]")
        .count(),
    ).toBe(0);
  });

  test("METRO-112 picking works with the context offline and makes no request of any kind", async ({
    page,
    context,
    baseURL,
  }) => {
    // The listener is attached before the page loads, so every request is seen, the chunk loads included.
    const requests: string[] = [];
    const settled = new Set<string>();
    page.on("request", (request) => requests.push(request.url()));
    page.on("requestfinished", (request) => settled.add(request.url()));
    page.on("requestfailed", (request) => settled.add(request.url()));
    page.on("websocket", (socket) => requests.push(socket.url()));
    await page.route("**/api/vitals", (route) => route.fulfill({ status: 204 }));
    const stub = await open(page);
    await expect
      .poll(() => requests.some((url) => url.includes("web-vitals-")), { timeout: 10_000 })
      .toBe(true);
    await expect
      .poll(() => requests.filter((url) => !settled.has(url)).length, { timeout: 10_000 })
      .toBe(0);
    // The result's eyebrow uses the mono font, which the browser fetches the first time
    // it is drawn. Draw them online first (a first-ever offline use shows the system mono font until the
    // offline cache of METRO-106 holds the file; recorded in https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-112.md), then go offline.
    await pick(page, "motijheel");
    await expect(page.getByRole("article")).toBeVisible();
    // planning#302: the first focus starts the Maps chain (adapter chunk, then script). The settled poll below can
    // fall between the chunk's answer and the script request, so wait for the libraries before going offline.
    await stub.loaded();
    await expect
      .poll(() => requests.some((url) => url.includes("jetbrains-mono")), { timeout: 10_000 })
      .toBe(true);
    await expect
      .poll(() => requests.filter((url) => !settled.has(url)).length, { timeout: 10_000 })
      .toBe(0);
    const loaded = requests.length;
    await context.setOffline(true);
    // Whole station names and a two-character text, so this does not depend on the browser's offline emulation
    // to keep Google out: none of them asks Google at all.
    await pick(page, "Karwan Bazar");
    await expect(page.getByRole("heading", { level: 2, name: "Karwan Bazar" })).toBeFocused();
    await expect(page.locator("svg.map .map__pin--hl")).toHaveCount(1);
    await combo(page).fill("zz");
    await expect(page.getByText("No station matches that name.")).toBeVisible();
    await page.getByRole("button", { name: "Browse all 16 stations" }).click();
    await expect(popup(page).getByRole("option")).toHaveCount(16);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await expect(page.getByRole("article")).toBeVisible();
    await expectNoGoogleAsked(stub);
    // Not one request after the network went away: no fetch, no beacon, no image, no stylesheet, no socket.
    expect(requests.slice(loaded).filter((url) => !url.endsWith("/api/vitals"))).toEqual([]);
    const origin = new URL(baseURL ?? "").origin;
    expect(
      requests.filter(
        (url) => !(url.startsWith(`${origin}/`) || url.startsWith("https://maps.googleapis.com/")),
      ),
    ).toEqual([]);
  });

  test("METRO-112 the built files carry no Sample data tag and no mock-only class", () => {
    const dist = "apps/web/dist";
    const names = readdirSync(dist, { recursive: true, withFileTypes: true }).filter(
      (entry) => entry.isFile() && /\.(css|html|js|json|svg|txt|webmanifest)$/u.test(entry.name),
    );
    expect(names.length).toBeGreaterThan(8);
    const marker = /sample data|mock-only|tag--sample/iu;
    const found = names
      .filter((entry) => marker.test(readFileSync(join(entry.parentPath, entry.name), "utf8")))
      .map((entry) => entry.name);
    expect(found).toEqual([]);
    // METRO-112 forbade the word in every built script until the offline shell worker of METRO-106 existed
    // (owner ruling). It exists now, so the claim may appear, but only with the worker in the build and only in
    // two places: the one sentence in exactly one built script, and (METRO-122, below) the two share-image alt texts in
    // index.html, each with exactly the allowed sentence. Comments are stripped, so any "offline" in a built
    // script is a user-visible string. Any other file, sentence or place fails, as does the sentence without
    // the worker.
    // planning#160: the offline chip and the event name are allowed only as `read` and the checks below say (see the
    // comment above `CHIP_CHUNK_NAME`).
    const claims = names.filter(
      (entry) => /\.(js|html)$/u.test(entry.name) && /offline/iu.test(read(entry)),
    );
    for (const entry of claims.filter(({ name }) => isOnlineChunk(name))) {
      const text = read(entry);
      // One add and one remove call: the event name, never more often.
      expect(text.match(OFFLINE_EVENT)?.length ?? 0, entry.name).toBeLessThanOrEqual(2);
      expect(text.replaceAll(OFFLINE_EVENT, ""), entry.name).not.toMatch(/offline/iu);
    }
    for (const entry of claims.filter(({ name }) => isChipChunk(name))) {
      const text = read(entry);
      expect(text.match(CHIP_TEXT), entry.name).toHaveLength(1);
      expect(text.match(CHIP_CLASS)?.length ?? 0, entry.name).toBeLessThanOrEqual(1);
      expect(text.replaceAll(CHIP_TEXT, "").replaceAll(CHIP_CLASS, ""), entry.name).not.toMatch(
        /offline/iu,
      );
    }
    // METRO-122 (ticket-specified update, not a loosening): index.html is the one other file that may say it, and
    // only as the owner-approved alt text of the share image (og:image:alt and twitter:image:alt), each with
    // exactly the allowed sentence. Every other file, and every other place in index.html, still fails.
    // planning#244: every route has its own page with the same head (`fare.html` and the rest beside the prerendered
    // index.html), so each page is held to the same rule as index.html.
    const ALLOWED_SENTENCE = "Stations and fares work offline.";
    const pages = claims.filter((entry) => entry.name.endsWith(".html"));
    // planning#305: and each station's page (`station/<id>.html`). planning#306: and each fare pair's page
    // (`fare/<from>/<to>.html`, named by its To station here).
    const { stations } = baselineDataset;
    expect(pages.map(({ name }) => name).toSorted()).toEqual(
      [
        // planning#324: `station/404.html` and `fare/404.html` are copies of station.html and fare.html.
        "404.html",
        "404.html",
        "fare.html",
        "index.html",
        "line.html",
        "settings.html",
        "station.html",
        "terms.html",
        ...stations.map(({ id }) => `${id}.html`),
        ...stations.flatMap((from) =>
          stations.filter((to) => to !== from).map((to) => `${to.id}.html`),
        ),
      ].toSorted(),
    );
    expect(
      pages.filter(({ parentPath }) => /[\\/]fare[\\/][a-z0-9-]+$/u.test(parentPath)),
    ).toHaveLength(240);
    for (const page of pages) {
      const pageText = read(page);
      expect(pageText.match(/offline/giu), page.name).toHaveLength(2);
      for (const property of ["og:image:alt", "twitter:image:alt"]) {
        const tag = new RegExp(
          `<meta\\s+(?:property|name)="${property}"\\s+content="([^"]*)"`,
          "u",
        ).exec(pageText);
        expect(tag?.[1]?.match(/offline/giu), `${page.name} ${property}`).toHaveLength(1);
        expect(tag?.[1], `${page.name} ${property}`).toContain(ALLOWED_SENTENCE);
      }
      expect(pageText.replaceAll(ALLOWED_SENTENCE, ""), page.name).not.toMatch(/offline/iu);
    }
    const scriptClaims = claims.filter(
      ({ name }) => !name.endsWith(".html") && !isOnlineChunk(name) && !isChipChunk(name),
    );
    expect(scriptClaims.map((entry) => entry.name)).toHaveLength(1);
    const [claimFile] = scriptClaims;
    const claimText = read({
      parentPath: claimFile?.parentPath ?? "",
      name: claimFile?.name ?? "",
    });
    // planning#193: the sentence lives in whichever chunk holds Nearby's copy (a chunk Nearby now shares with
    // Settings), so the file is not named; it is still exactly one script, once, with exactly this wording.
    expect(claimFile?.name).toMatch(/\.js$/u);
    expect(claimText.match(/offline/giu)).toHaveLength(1);
    expect(
      claimText.replaceAll(
        "You’re offline. Stations and fares still work. Place search returns when you reconnect.",
        "",
      ),
    ).not.toMatch(/offline/iu);
    // Backed by the worker: sw.js is built beside index.html, precaches the shell, and the app registers it.
    const worker = readFileSync(join(dist, "client", "sw.js"), "utf8");
    expect(worker).toContain("metro-shell-");
    expect(worker).toContain("precache");
    const registration = names.find((entry) => /^register-.*\.js$/u.test(entry.name));
    expect(registration).toBeDefined();
    expect(
      readFileSync(join(registration?.parentPath ?? "", registration?.name ?? ""), "utf8"),
    ).toContain("/sw.js");
    // Control: the check reads real files (the lazy screen's chunk is among them) and its pattern can match.
    expect(names.some((entry) => /^Nearby-.*\.js$/u.test(entry.name))).toBe(true);
    expect(marker.test('<span class="tag--sample mock-only">Sample data</span>')).toBe(true);
  });
});
