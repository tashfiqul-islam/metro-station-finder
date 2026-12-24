import type { Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import {
  animationsSettled,
  emulateMedia,
  expect,
  mapReady,
  mediaMatches,
  screenReady,
  test,
} from "./fixtures";
import {
  expectNoCoordinateInApi,
  installMapsStub,
  placeOptions,
  placeQuery,
  placeSearch,
  searchForPlace,
  trackApiRequests,
} from "./maps-stub";
import type { MapsStub, StubOptions } from "./maps-stub";

/** The directions view. The stub's routes are not real streets. */

const mapDesc = (page: Page) => page.locator(".line-map svg.map desc");
const sheetKind = (page: Page) => page.locator(".app").getAttribute("data-sheet");

async function open(page: Page, options: StubOptions = {}): Promise<MapsStub> {
  const stub = await installMapsStub(page, options);
  await page.goto("/");
  await screenReady(page);
  await mapReady(page);
  return stub;
}

function modes(request: unknown): string {
  return isRecord(request) && typeof request["travelMode"] === "string"
    ? request["travelMode"]
    : "";
}

test.describe("directions view", () => {
  test("At rest Nearby shows the search and one Use my location over the whole line, with no sheet", async ({
    page,
  }) => {
    await open(page);
    await expect(placeSearch(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Use my location" })).toHaveCount(1);
    await expect(page.locator("#consent")).toHaveText(
      "Your position and searches go only to Google.",
    );
    expect(await sheetKind(page)).toBe("none");
    await expect(mapDesc(page)).toContainText("All 16 stations");
    await page.getByText("Details", { exact: true }).click();
    await expect(page.getByText(/not sent to our server/u)).toBeVisible();
    // The full text links the Terms page, and describes the button too.
    await expect(page.getByRole("link", { name: "Terms and privacy" })).toHaveAttribute(
      "href",
      "/terms",
    );
    await expect(page.getByRole("button", { name: "Use my location" })).toHaveAttribute(
      "aria-describedby",
      "consent consent-full",
    );
  });

  test("A chosen place opens directions with a walking time, and the map shows only the route", async ({
    page,
  }) => {
    const stub = await open(page);
    const api = trackApiRequests(page);
    await searchForPlace(page, "motijheel");
    const heading = page.getByRole("heading", { level: 2, name: "Motijheel" });
    await expect(heading).toBeFocused();
    const card = page.getByRole("region", { name: "Directions" });
    const sheet = page.getByRole("article", { name: "Motijheel" });
    await expect(
      card.getByRole("button", { name: /^To: Motijheel Area, change the end$/u }),
    ).toBeVisible();
    await expect(card.getByRole("combobox", { name: "From" })).toHaveValue(/.+/u);
    await expect(sheet.getByRole("button", { name: /Walk 15 min/u })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    // Google Maps opens the same route, both ends by name and place ID.
    await expect(page.getByRole("link", { name: /Open in Google Maps/u })).toHaveAttribute(
      "href",
      "https://www.google.com/maps/dir/?api=1&origin=Motijheel+Metro+Rail+Station&origin_place_id=ChIJGUn2O8C5VTcRQr7nsm1YvAc&destination=Motijheel+Area%2C+Dhaka&destination_place_id=stub-motijheel&travelmode=walking",
    );
    await expect(mapDesc(page)).toContainText("Only the route and its two ends are shown.");
    expect(await sheetKind(page)).toBeNull();
    await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
    expect((await stub.calls()).routes.map(modes)).toEqual(["WALKING"]);
    await expectNoCoordinateInApi(page, api);
  });

  test("Car asks for one car route when chosen, shows its time and switches back without asking", async ({
    page,
  }) => {
    const stub = await open(page);
    await searchForPlace(page, "motijheel");
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    expect((await stub.calls()).routes.map(modes)).toEqual(["WALKING"]);
    await page.getByRole("button", { name: /Car/u }).click();
    await expect(page.locator(".dir-summary__time")).toHaveText("6 min");
    await expect(page.getByRole("button", { name: /Car 6 min/u })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(mapDesc(page)).toContainText("A solid car route is drawn.");
    await expect(page.getByRole("link", { name: /Open in Google Maps/u })).toHaveAttribute(
      "href",
      /travelmode=driving/u,
    );
    await page.getByRole("button", { name: /Walk/u }).click();
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    const sent = (await stub.calls()).routes;
    expect(sent.map(modes)).toEqual(["WALKING", "DRIVING"]);
    // No live traffic, and only the three fields the app shows.
    expect(sent[1]).toMatchObject({
      routingPreference: "TRAFFIC_UNAWARE",
      fields: ["distanceMeters", "durationMillis", "path"],
    });
  });

  test("Another nearby station routes there and takes focus, and Close returns to rest", async ({
    page,
  }) => {
    const stub = await open(page);
    await searchForPlace(page, "motijheel");
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    await page.getByRole("button", { name: /Route to Bangladesh Secretariat/u }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Bangladesh Secretariat" }),
    ).toBeFocused();
    await expect(mapDesc(page)).toContainText("Highlighted: Bangladesh Secretariat.");
    await expect.poll(async () => (await stub.calls()).routes.length).toBe(2);

    await page.getByRole("button", { name: "Close directions" }).click();
    await expect(placeSearch(page)).toBeFocused();
    await expect(mapDesc(page)).toContainText("All 16 stations");
    await expect(page.locator(".result")).toHaveCount(0);
    expect(await sheetKind(page)).toBe("none");
  });
});

test.describe("directions view on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("The map and its controls start under the floating card, at rest and with directions", async ({
    page,
  }) => {
    await open(page);
    const below = async (): Promise<void> => {
      const card = await page.locator(".top-card").first().boundingBox();
      const controls = await page.locator(".map-controls").boundingBox();
      if (card === null || controls === null) throw new Error("no layout");
      expect(controls.y).toBeGreaterThanOrEqual(card.y + card.height);
    };
    await below();
    // With no sheet, the base map and Google's marks at its bottom reach down to the tab bar.
    await page.locator(".gmap").waitFor({ state: "attached" });
    await expect
      .poll(async () => {
        const map = await page.locator(".gmap").boundingBox();
        const tabs = await page.getByRole("navigation", { name: "Sections" }).boundingBox();
        return (
          map !== null &&
          tabs !== null &&
          map.y + map.height <= tabs.y + 0.5 &&
          map.y + map.height > tabs.y - 40
        );
      })
      .toBe(true);
    await searchForPlace(page, "motijheel");
    await expect(page.locator(".app")).toHaveAttribute("data-top", "directions");
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    await below();
    // The card's height comes from CSS here, not from a measured inline value.
    expect(await page.locator(".app").getAttribute("style")).toBeNull();
  });

  test("A card that grows writes its height, so the map controls stay below it", async ({
    page,
    context,
  }) => {
    await open(page);
    const card = page.locator(".top-card").first();
    const before = (await card.boundingBox())?.height ?? 0;
    // The app's last load of its own (the idle web-vitals chunk) finishes first, so no request fails offline.
    await expect
      .poll(() =>
        page.evaluate(() =>
          performance.getEntriesByType("resource").some((entry) => /web-vitals-/u.test(entry.name)),
        ),
      )
      .toBe(true);
    await context.setOffline(true);
    await expect(
      page.getByText(
        "You’re offline. Stations and fares still work. Place search returns when you reconnect.",
      ),
    ).toBeVisible();
    await expect.poll(async () => (await card.boundingBox())?.height ?? 0).toBeGreaterThan(before);
    // Taller than its CSS height, so the shell carries the measured value.
    await expect
      .poll(() => page.locator(".app").evaluate((node) => node.style.getPropertyValue("--top-h")))
      .toMatch(/^\d+px$/u);
    await expect
      .poll(async () => {
        const box = await card.boundingBox();
        const controls = await page.locator(".map-controls").boundingBox();
        return box !== null && controls !== null && controls.y >= box.y + box.height;
      })
      .toBe(true);
    await context.setOffline(false);
  });

  test("The sheet's grip drags it with touch between peek and half", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium takes touch input through CDP");
    await open(page);
    await searchForPlace(page, "motijheel");
    await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
    await animationsSettled(page);
    const box = await page.getByRole("button", { name: /^Resize panel/u }).boundingBox();
    if (box === null) throw new Error("the grip has no box");
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", at: number): Promise<unknown> =>
      cdp.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: type === "touchEnd" ? [] : [{ x, y: at }],
      });
    await touch("touchStart", y);
    for (let step = 1; step <= 8; step += 1) await touch("touchMove", y - step * 25);
    await touch("touchEnd", y - 200);
    await expect(page.locator(".app")).toHaveAttribute("data-snap", "half");
  });
});

test("In forced colours the chosen mode keeps a visible underline", async ({ page }) => {
  await emulateMedia(page, { forcedColors: "active" });
  await open(page);
  test.skip(
    !(await mediaMatches(page, "(forced-colors: active)")),
    "this browser does not emulate forced colours",
  );
  await searchForPlace(page, "motijheel");
  const colours = await page.getByRole("button", { name: /^Walk/u }).evaluate((node) => ({
    line: getComputedStyle(node, "::after").backgroundColor,
    page: getComputedStyle(document.body).backgroundColor,
  }));
  expect(colours.line).not.toBe(colours.page);
});

/** Where the element is, in CSS pixels from the top left of the viewport. */
interface Box {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

async function boxOf(page: Page, selector: string): Promise<Box> {
  return page
    .locator(selector)
    .first()
    .evaluate((node) => {
      const { left, top, right, bottom } = node.getBoundingClientRect();
      return { left, top, right, bottom };
    });
}

/** Boxes that share an edge do not overlap; Firefox rounds each to 1/60 px, so less than half a pixel is a shared edge. */
const overlap = (a: Box, b: Box): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.5 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.5;

/** Common Android sizes in Dhaka, the smallest supported width, and a common larger phone. */
const PHONES = [
  { width: 390, height: 844 },
  { width: 360, height: 640 },
  { width: 320, height: 640 },
] as const;

for (const size of PHONES) {
  test.describe(`directions at ${size.width} x ${size.height}`, () => {
    test.use({ viewport: size, hasTouch: true });

    test("The grip and the whole Google Maps button show at the resting sheet, and the card stays low", async ({
      page,
    }) => {
      await open(page);
      await searchForPlace(page, "motijheel");
      await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
      await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
      await animationsSettled(page);
      const sheet = await boxOf(page, ".panel");
      for (const part of [".dir-modes", ".dir-open"]) {
        const box = await boxOf(page, part);
        expect(box.top, part).toBeGreaterThanOrEqual(sheet.top);
        expect(box.bottom, part).toBeLessThanOrEqual(sheet.bottom);
      }
      // The grip keeps its 44 px target, and nothing covers it.
      const grip = await boxOf(page, ".panel__grip");
      expect(grip.bottom - grip.top).toBeGreaterThanOrEqual(44);
      expect(
        await page.evaluate(
          ([x, top, bottom]) =>
            [top + 2, (top + bottom) / 2, bottom - 2].every(
              (y) =>
                document.elementFromPoint(x, y)?.matches(".panel__grip, .panel__grip *") === true,
            ),
          [(grip.left + grip.right) / 2, grip.top, grip.bottom] as const,
        ),
      ).toBe(true);
      const card = await boxOf(page, ".dir-card");
      expect(card.bottom - card.top).toBeLessThanOrEqual(112);
    });

    test("The grip and a focused snap button never reach over the map, where Google's logo and terms are", async ({
      page,
    }) => {
      await open(page);
      await searchForPlace(page, "motijheel");
      await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
      for (const control of [".panel__grip", ".panel__snap--down", ".panel__snap--up"]) {
        await page.locator(control).focus();
        await animationsSettled(page);
        const box = await boxOf(page, control);
        for (const mark of [".stub-logo", ".stub-terms"])
          expect(overlap(box, await boxOf(page, `.gmap ${mark}`)), `${control} ${mark}`).toBe(
            false,
          );
        // Google's terms can be wider than the stub's, so no part of the control may be over the map.
        expect(box.top, control).toBeGreaterThanOrEqual((await boxOf(page, ".gmap")).bottom - 0.5);
      }
    });

    test("A mode change and a swap move nothing in the sheet, while the route loads or once it answers", async ({
      page,
    }) => {
      const stub = await open(page, { holdRoute: true });
      await searchForPlace(page, "motijheel");
      await expect(page.getByText("Finding the walking route…")).toBeVisible();
      await animationsSettled(page);
      const parts = [".dir-modes", ".dir-station", ".dir-open", ".result__fare", ".dir-also"];
      const places = async (): Promise<readonly number[]> =>
        Promise.all(parts.map(async (part) => Math.round((await boxOf(page, part)).top)));
      const resting = await places();
      await page.getByRole("button", { name: /^Car/u }).click();
      await expect(page.getByText("Finding the car route…")).toBeVisible();
      expect(await places()).toEqual(resting);
      await stub.releaseRoute();
      await expect(page.locator(".dir-summary__time")).toHaveText("6 min");
      expect(await places()).toEqual(resting);
      await page.getByRole("button", { name: /^Walk/u }).click();
      await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
      expect(await places()).toEqual(resting);
      await page.getByRole("button", { name: "Swap start and end" }).click();
      await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
      expect(await places()).toEqual(resting);
    });

    test("The station's name and Google's marks are clear of the map controls", async ({
      page,
    }) => {
      await open(page, { movingCamera: true });
      await searchForPlace(page, "motijheel");
      const name = page.locator(".gmap svg.map__marks .map__end-name");
      // The nearest, then the longest name in the list.
      for (const station of ["Motijheel", "Bangladesh Secretariat"]) {
        if (station !== "Motijheel")
          await page.locator(".dir-field select").selectOption({ label: station });
        await expect(name).toHaveText(station);
        await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
        await animationsSettled(page);
        const controls = await boxOf(page, ".map-controls");
        for (const mark of [".map__end-name", ".map__pin--hl", ".stub-logo", ".stub-terms"])
          expect(overlap(controls, await boxOf(page, `.gmap ${mark}`)), mark).toBe(false);
      }
    });
  });
}

for (const height of [600, 568]) {
  test.describe(`directions on a short phone at 360 x ${height}`, () => {
    test.use({ viewport: { width: 360, height }, hasTouch: true });

    test("No map label runs under the top card, whichever way the route goes", async ({ page }) => {
      await open(page, { movingCamera: true });
      await searchForPlace(page, "motijheel");
      await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
      for (const station of ["Motijheel", "Bangladesh Secretariat", "Uttara North"]) {
        // The nearest station is chosen already, and its option reads "Motijheel (nearest)".
        if (station !== "Motijheel")
          await page.locator(".dir-field select").selectOption({ label: station });
        await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
        await animationsSettled(page);
        const card = await boxOf(page, ".dir-card");
        // Found and measured in one step: a label drawn again in between would be off the page, at 0.
        const tops = await page.evaluate(() =>
          [...document.querySelectorAll(".gmap :is(.map__end-name, .map__time)")].map(
            (node) => node.getBoundingClientRect().top,
          ),
        );
        for (const top of tops) expect(top, station).toBeGreaterThanOrEqual(card.bottom - 0.5);
      }
    });
  });
}

/** `fit`: whether the map has room for the button that frames the route. */
const SHORT = [
  { width: 375, height: 548, text: "100%", fit: 0 },
  { width: 360, height: 600, text: "100%", fit: 0 },
  { width: 390, height: 844, text: "100%", fit: 1 },
  { width: 390, height: 844, text: "200%", fit: 1 },
  { width: 360, height: 600, text: "200%", fit: 0 },
] as const;

for (const { width, height, text, fit } of SHORT) {
  test.describe(`map controls at ${width} x ${height} with text at ${text}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test("No map control covers Google's logo or terms, zoom stays and the Google Maps button shows whole", async ({
      page,
    }) => {
      await open(page, { movingCamera: true });
      await page.evaluate(
        (size) => document.documentElement.style.setProperty("font-size", size),
        text,
      );
      // A tap, as on a phone: the station's name then takes focus once the sheet is up.
      await placeSearch(page).tap();
      await placeSearch(page).fill(placeQuery("motijheel"));
      await placeOptions(page).first().tap();
      await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
      await expect(page.locator(".app")).toHaveAttribute("data-snap", "peek");
      await animationsSettled(page);
      await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Zoom out" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Show the route" })).toHaveCount(fit);
      const controls = await boxOf(page, ".map-controls");
      for (const mark of [".stub-logo", ".stub-terms"])
        expect(overlap(controls, await boxOf(page, `.gmap ${mark}`)), mark).toBe(false);
      const sheet = await boxOf(page, ".panel");
      expect(controls.bottom).toBeLessThanOrEqual(sheet.top);
      // With text at 200% a short phone cannot hold the button and leave Google's marks clear, so the sheet scrolls.
      if (text === "200%" && height < 844) return;
      // The focus on the station's name scrolls nothing: the modes show whole too.
      if (text === "100%")
        expect(await page.locator(".panel__scroll").evaluate((node) => node.scrollTop)).toBe(0);
      const button = await boxOf(page, ".dir-open");
      expect(button.top).toBeGreaterThanOrEqual(sheet.top);
      expect(button.bottom).toBeLessThanOrEqual(sheet.bottom);
    });
  });
}

/** A home indicator: with a notch above it, and alone on a short phone. */
const SAFE_AREAS = [
  { width: 390, height: 844, top: 47, bottom: 34 },
  { width: 360, height: 620, top: 0, bottom: 24 },
] as const;

for (const { width, height, top, bottom } of SAFE_AREAS) {
  test.describe(`map controls at ${width} x ${height} with a safe area of ${top} and ${bottom}`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test("No map control covers Google's logo, its terms or the sheet over a home indicator", async ({
      page,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "only Chromium can set the safe area, through CDP");
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top, bottom } });
      await open(page, { movingCamera: true });
      await searchForPlace(page, "motijheel");
      await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
      for (const snap of ["peek", "half"]) {
        if (snap === "half")
          await page.getByRole("button", { name: /^Resize panel/u }).press("ArrowUp");
        await expect(page.locator(".app")).toHaveAttribute("data-snap", snap);
        await animationsSettled(page);
        const sheet = await boxOf(page, ".panel");
        // The sheet sits over the 84px tab bar and the home indicator.
        expect(sheet.bottom, snap).toBeCloseTo(height - 84 - bottom, 0);
        await expect(page.getByRole("button", { name: "Zoom in" })).toBeVisible();
        await expect(page.getByRole("button", { name: "Zoom out" })).toBeVisible();
        const controls = await boxOf(page, ".map-controls");
        for (const mark of [".stub-logo", ".stub-terms"])
          expect(overlap(controls, await boxOf(page, `.gmap ${mark}`)), `${snap} ${mark}`).toBe(
            false,
          );
        expect(controls.bottom, snap).toBeLessThanOrEqual(sheet.top);
        // The frame that the camera and the controls are measured by ends 8px over the map's end.
        const frame = await boxOf(page, ".app__map-frame");
        expect.soft((await boxOf(page, ".gmap")).bottom - frame.bottom, snap).toBeCloseTo(8, 0);
      }
      const drawn = async (): Promise<number> => {
        const sheet = await boxOf(page, ".panel");
        return Math.round(sheet.bottom - sheet.top);
      };
      // Pulled past the top, the sheet stops where it rests: 24px under the 102px card, over the 84px tab bar.
      const full = height - top - bottom - 102 - 24 - 84;
      const grip = await boxOf(page, ".panel__grip");
      const x = (grip.left + grip.right) / 2;
      await page.mouse.move(x, grip.top + 22);
      await page.mouse.down();
      await page.mouse.move(x, 0, { steps: 5 });
      await expect.poll(drawn).toBe(full);
      await page.mouse.up();
      await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
      await animationsSettled(page);
      expect(await drawn()).toBe(full);
    });
  });
}

test.describe("a drag released over a home indicator", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("The sheet settles by the heights it rests at, without the safe area", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "only Chromium can set the safe area, through CDP");
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 47, bottom: 34 } });
    await open(page);
    await searchForPlace(page, "motijheel");
    await page.getByRole("button", { name: /^Resize panel/u }).press("ArrowUp");
    await animationsSettled(page);
    // Half rests at 411px and full at 553px, so the middle is 482px.
    for (const { to, snap } of [
      { to: 474, snap: "half" },
      { to: 490, snap: "full" },
    ]) {
      const sheet = await boxOf(page, ".panel");
      expect(sheet.bottom - sheet.top).toBeCloseTo(411, 0);
      const grip = await boxOf(page, ".panel__grip");
      const x = (grip.left + grip.right) / 2;
      await page.mouse.move(x, grip.top + 22);
      await page.mouse.down();
      await page.mouse.move(x, grip.top + 22 - (to - 411), { steps: 5 });
      await page.mouse.up();
      await expect(page.locator(".app"), `${to}px`).toHaveAttribute("data-snap", snap);
      await animationsSettled(page);
    }
  });
});

test.describe("directions zoomed in on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("The station keeps its name when the rider zooms in, moves the map to it and zooms out again", async ({
    page,
  }) => {
    await open(page, { movingCamera: true });
    await searchForPlace(page, "motijheel");
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    await page.locator(".dir-field select").selectOption({ label: "Uttara North" });
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    await animationsSettled(page);
    const name = page.locator(".gmap .map__end-name");
    await expect(name).toHaveText("Uttara North");
    const route = page.locator(".gmap .map__walk");
    const height = async (): Promise<number> => {
      const box = await boxOf(page, ".gmap .map__walk");
      return box.bottom - box.top;
    };
    const framed = await height();
    const zoomIn = page.getByRole("button", { name: "Zoom in" });
    await zoomIn.click();
    await zoomIn.click();
    await expect.poll(height).toBeGreaterThan(3 * framed);
    // The station is the route's top end, now off the screen: the arrow keys bring it into the frame.
    const frame = await boxOf(page, ".app__map-frame");
    const mark = async (): Promise<number> => (await boxOf(page, ".gmap .map__pin--hl")).top;
    const map = page.locator("svg.map--overlay");
    await expect
      .poll(async () => {
        if ((await mark()) < frame.top + 80) await map.press("ArrowUp");
        return mark();
      })
      .toBeGreaterThanOrEqual(frame.top + 80);
    await expect(route).toHaveCount(1);
    await expect(name).toHaveText("Uttara North");
    const label = await boxOf(page, ".gmap .map__end-name");
    expect(label.top).toBeGreaterThanOrEqual((await boxOf(page, ".dir-card")).bottom);
    expect(label.bottom).toBeLessThanOrEqual(frame.bottom);
    const zoomOut = page.getByRole("button", { name: "Zoom out" });
    await zoomOut.click();
    await zoomOut.click();
    await expect.poll(height).toBeLessThan(1.5 * framed);
    await expect(name).toHaveText("Uttara North");
  });
});

/** Pixels near the colour in a screenshot of the box, decoded in a blank page (the app's own page has a strict CSP). */
async function pixelsNear(page: Page, box: Box, colour: string): Promise<number> {
  const shot = await page.screenshot({
    clip: { x: box.left, y: box.top, width: box.right - box.left, height: box.bottom - box.top },
  });
  const blank = await page.context().newPage();
  const count = await blank.evaluate(
    async ([data, wanted]) => {
      const bytes = Uint8Array.from(atob(data), (char) => char.codePointAt(0) ?? 0);
      const image = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      if (context === null) throw new Error("no 2d canvas");
      context.drawImage(image, 0, 0);
      const { data: seen } = context.getImageData(0, 0, image.width, image.height);
      const [red = 0, green = 0, blue = 0] = (wanted.match(/\d+/gu) ?? []).map(Number);
      let near = 0;
      for (let at = 0; at < seen.length; at += 4) {
        const off =
          Math.abs((seen[at] ?? 0) - red) +
          Math.abs((seen[at + 1] ?? 0) - green) +
          Math.abs((seen[at + 2] ?? 0) - blue);
        if (off < 120) near += 1;
      }
      return near;
    },
    [shot.toString("base64"), colour] as const,
  );
  await blank.close();
  return count;
}

test.describe("map names", () => {
  test.use({ deviceScaleFactor: 3, viewport: { width: 390, height: 844 } });

  test("A name's halo covers none of its letters", async ({ page }) => {
    await open(page, { movingCamera: true });
    await searchForPlace(page, "motijheel");
    await page.locator(".dir-field select").selectOption({ label: "Dhaka University" });
    await expect(page.locator(".dir-summary__time")).toHaveText("15 min");
    await animationsSettled(page);
    const name = page.locator(".gmap .map__end-name");
    await expect(name).toHaveText("Dhaka University");
    const box = await boxOf(page, ".gmap .map__end-name");
    const colour = await name.evaluate((node) => getComputedStyle(node).fill);
    const withHalo = await pixelsNear(page, box, colour);
    // The letters alone: WebKit can paint each letter's halo over the letter before it.
    await page.locator(".gmap .map__marks").evaluate((marks) => {
      for (const text of marks.querySelectorAll("text")) text.style.setProperty("stroke", "none");
    });
    const alone = await pixelsNear(page, box, colour);
    expect(alone).toBeGreaterThan(100);
    expect(withHalo / alone).toBeGreaterThan(0.95);
  });
});
