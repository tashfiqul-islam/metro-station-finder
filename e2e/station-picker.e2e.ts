import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import type { Locator, Page } from "@playwright/test";

import { baselineDataset } from "../packages/core/src/stations/dataset.ts";
import {
  animationsSettled,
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
 * Station search and the picked station's result, from our own data. The stub answers every places query with nothing;
 * `place-search.e2e.ts` covers the places.
 */
const MAP_NAME = "Schematic map of MRT Line 6";

async function open(page: Page, saved?: "light" | "dark"): Promise<MapsStub> {
  if (saved !== undefined) {
    await page.addInitScript((value) => localStorage.setItem("msf:v1:theme", value), saved);
  }
  // The stub's map never reports idle, so the schematic under test stays.
  const stub = await installMapsStub(page, { emptySuggestions: true, holdIdle: true });
  await page.goto("/");
  await screenReady(page);
  await mapReady(page);
  await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeVisible();
  await expect(combo(page)).toBeVisible();
  return stub;
}

/**
 * A whole station name asks Places nothing: no suggestions, no place details, no route. The absence means something
 * only once the code that would ask is in the app's hands, so this first waits for the Maps libraries.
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

// The built files may say "offline" only where the claim is true or is no claim: the offline chip's text and class,
// the `offline` event name, the offline notice and the share image's text. References to the chip's own file name are
// stripped before the scan; any other use of the word fails.
const CHIP_CHUNK_NAME = /OfflineChip-[A-Za-z0-9_-]+\.(js|css)/gu;
const read = (entry: { readonly parentPath: string; readonly name: string }): string =>
  readFileSync(join(entry.parentPath, entry.name), "utf8").replaceAll(CHIP_CHUNK_NAME, "");
const OFFLINE_EVENT = /(?:add|remove)EventListener\([`"']offline[`"']/gu;
const CHIP_TEXT = /[`"']Offline[`"']/gu;
const CHIP_CLASS = /[`"']offline-chip[`"']/gu;
const isOnlineChunk = (name: string) => /^online-[A-Za-z0-9_-]+\.js$/u.test(name);
const isChipChunk = (name: string) => /^OfflineChip-[A-Za-z0-9_-]+\.js$/u.test(name);

test.describe("station picker", () => {
  test("One press on the clear button empties the field while the list is open", async ({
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

  test("The arrows wrap, Enter picks, Escape twice clears, and the result heading takes focus", async ({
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
    // Empty text lists nothing, so the arrows have no list to open.
    await box.press("ArrowDown");
    await expect(box).toHaveAttribute("aria-expanded", "false");
    await box.fill("mir");
    await expect(popup(page).getByRole("option")).toHaveCount(2);
    await box.press("Home");
    expect(await box.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(0);
    await expect(box).not.toHaveAttribute("aria-activedescendant", /.+/u);
    await box.press("End");
    expect(await box.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(3);
    await box.press("ArrowDown");
    await box.press("Enter");
    const heading = page.getByRole("heading", { level: 2, name: "Mirpur 11" });
    await expect(heading).toBeFocused();
    await expect(heading).toHaveAttribute("tabindex", "-1");
  });

  test("A picked station shows its fare range, its source and its place on the map, says nothing about a walk, and leads to the map", async ({
    page,
  }) => {
    const stub = await open(page);
    await pick(page, "Karwan Bazar");
    await expectNoGoogleAsked(stub);
    const result = page.getByRole("article");
    await expect(result.getByRole("heading", { level: 2, name: "Karwan Bazar" })).toBeFocused();
    await expect(combo(page)).toHaveValue("Karwan Bazar");
    await expect(combo(page)).toHaveAttribute("aria-expanded", "false");
    await expect(result).toContainText("Stop 12 of 16");
    await expect(result).toContainText("Single fare from this station");
    // One visible range with no space around the dash, and the spoken range beside it.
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
    // The sheet settles at peek, so the map keeps most of the screen.
    expect(await snap(page)).toBe("peek");
    await page.getByRole("button", { name: "Show on map" }).click();
    expect(await snap(page)).toBe("peek");
    await expect(page.getByRole("application", { name: MAP_NAME, exact: true })).toBeFocused();
    // Our elements carry no inline style. Google's map element may; our own marks inside it may not.
    expect(
      await page
        .locator("[style]:not(.gmap, .gmap *), .map__marks[style], .map__marks [style]")
        .count(),
    ).toBe(0);
  });

  test("The Directions link carries only the station, by its Google name and place ID", async ({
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
    // Any other parameter, and any coordinate, fails.
    expect(Object.fromEntries(url.searchParams)).toEqual({
      api: "1",
      destination: "Motijheel Metro Rail Station",
      destination_place_id: "ChIJGUn2O8C5VTcRQr7nsm1YvAc",
      travelmode: "walking",
    });
  });

  test("With no match the message and Browse all stay reachable by keyboard after the field loses focus", async ({
    page,
  }) => {
    await open(page);
    const box = combo(page);
    await box.fill("Sadarghat");
    await expect(page.getByText("No place or station matches that name.")).toBeVisible();
    await expect(box).toHaveAttribute("aria-expanded", "false");
    // Tab leaves the field for its Clear button, then reaches Browse all.
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Clear search" })).toBeFocused();
    await page.keyboard.press("Tab");
    const browse = page.getByRole("button", { name: "Browse all 16 stations" });
    await expect(browse).toBeFocused();
    await expect(page.getByText("No place or station matches that name.")).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(box).toBeFocused();
    await expect(popup(page).getByRole("option")).toHaveCount(16);
    // Our own stations carry no Google attribution.
    await expect(page.getByText("Google Maps")).toHaveCount(0);
  });

  test("Typing opens the list in the floating card, the suggestions visible, on top and scrolling within the list", async ({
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
    await animationsSettled(page);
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

  test("Tab reaches the Home link first, the search field before Use my location, and the map last", async ({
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
    // Where this browser Tabs to links, the skip link comes first, then the Home link in the header. Nearby on a phone
    // draws no header: the first stop after the skip link and the tabs is its search card, in the panel.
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
    // The field, then the one Use my location.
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

  test("The open list, the no-match state and the result pass axe in dark", async ({ page }) => {
    await open(page, "dark");
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await combo(page).fill("mir");
    await expect(popup(page).getByRole("option")).toHaveCount(2);
    expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
    await combo(page).fill("Sadarghat");
    await expect(page.getByText("No place or station matches that name.")).toBeVisible();
    expect((await axeBuilder(page).analyze()).violations.map((v) => v.id)).toEqual([]);
    await pick(page, "shahbagh");
    await expect(page.getByRole("heading", { level: 2, name: "Shahbag" })).toBeFocused();
  });

  test("The popup rises in, and not under reduced motion", async ({ page }) => {
    for (const reducedMotion of ["no-preference", "reduce"] as const) {
      await emulateMedia(page, { reducedMotion });
      await open(page);
      expect(await mediaMatches(page, `(prefers-reduced-motion: ${reducedMotion})`)).toBe(true);
      await combo(page).fill("mir");
      const name = await popup(page).evaluate((node) => getComputedStyle(node).animationName);
      expect(name === "none", reducedMotion).toBe(reducedMotion === "reduce");
    }
  });

  test("Picking works with the connection off and makes no request of any kind", async ({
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
    // The result's mono font is fetched the first time it is drawn, and the Maps libraries load with the page: have
    // both before going offline.
    await pick(page, "motijheel");
    await expect(page.getByRole("article")).toBeVisible();
    await stub.loaded();
    await expect
      .poll(() => requests.some((url) => url.includes("jetbrains-mono")), { timeout: 10_000 })
      .toBe(true);
    await expect
      .poll(() => requests.filter((url) => !settled.has(url)).length, { timeout: 10_000 })
      .toBe(0);
    const loaded = requests.length;
    await context.setOffline(true);
    // None of these texts asks Google, so this does not depend on the browser's offline emulation to keep Google out.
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

  test("The built files carry no sample data and claim to work offline only where it is true", () => {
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
    // Comments are stripped from built scripts, so any "offline" in one is a string a rider can see.
    const claims = names.filter(
      (entry) => /\.(js|html)$/u.test(entry.name) && /offline/iu.test(read(entry)),
    );
    for (const entry of claims.filter(({ name }) => isOnlineChunk(name))) {
      const text = read(entry);
      // One add and one remove call.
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
    // A page says it only in the share image's text, twice. Every route, station and fare pair has its own page.
    const ALLOWED_SENTENCE = "Stations and fares work offline.";
    const pages = claims.filter((entry) => entry.name.endsWith(".html"));
    const { stations } = baselineDataset;
    expect(pages.map(({ name }) => name).toSorted()).toEqual(
      [
        // The copies of station.html and fare.html that answer an unknown station or pair.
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
    // The offline notice: in exactly one script, once, with exactly this wording. Chunk names change, so none is named.
    expect(claimFile?.name).toMatch(/\.js$/u);
    expect(claimText.match(/offline/giu)).toHaveLength(1);
    expect(
      claimText.replaceAll(
        "You’re offline. Stations and fares still work. Place search returns when you reconnect.",
        "",
      ),
    ).not.toMatch(/offline/iu);
    // The claim is backed by the worker, built beside index.html and registered by the app.
    const worker = readFileSync(join(dist, "client", "sw.js"), "utf8");
    expect(worker).toContain("metro-shell-");
    expect(worker).toContain("precache");
    const registration = names.find((entry) => /^register-.*\.js$/u.test(entry.name));
    expect(registration).toBeDefined();
    expect(
      readFileSync(join(registration?.parentPath ?? "", registration?.name ?? ""), "utf8"),
    ).toContain("/sw.js");
    // The check reads real files and its pattern can match.
    expect(names.some((entry) => /^Nearby-.*\.js$/u.test(entry.name))).toBe(true);
    expect(marker.test('<span class="tag--sample mock-only">Sample data</span>')).toBe(true);
  });
});
