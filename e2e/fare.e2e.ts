import type { Locator, Page } from "@playwright/test";

import {
  GOOGLE_HOSTS,
  animationsSettled,
  axeBuilder,
  emulateMedia,
  expect,
  fontsLoaded,
  mediaMatches,
  mapReady,
  screenReady,
  test,
  triggerReady,
} from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/**
 * planning#190: Route and fare in the real build with the enforced CSP and the Maps stub. The screen asks Google
 * nothing and calls no `/api`: stations and fares are bundled. Only station ids reach the URL.
 */
/** A shared trip link: the pair's own prerendered page (planning#306). */
const TRIP = "/fare/mirpur-11/shahbagh";

async function open(page: Page, path = "/fare"): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  // The map layer is its own lazy chunk; its four tab stops must be there before any control count.
  await mapReady(page);
  await expect(
    page.getByRole("application", { name: "Schematic map of MRT Line 6", exact: true }),
  ).toBeVisible();
}

const endButton = (page: Page, name: string): Locator =>
  page.getByRole("button", { name, exact: true });
const combo = (page: Page): Locator => page.getByRole("combobox");
const swap = (page: Page): Locator => page.getByRole("button", { name: "Swap stations" });
const ticket = (page: Page): Locator => page.getByRole("region", { name: "Single journey" });
const FARE_MAP =
  "Fares between all stations. Use the arrow keys to move, Enter to choose the trip.";
const slider = (page: Page, name: "From" | "To"): Locator =>
  page.getByRole("slider", { name, exact: true });
const fareMap = (page: Page): Locator =>
  page.getByRole("application", { name: FARE_MAP, exact: true });
const area = (page: Page): Locator => page.locator(".scrub__area");

/** The centre of tick `stop` (1-based) of the scrubber, in page coordinates, the track scrolled into view. */
async function tickAt(page: Page, stop: number): Promise<{ x: number; y: number }> {
  await area(page).scrollIntoViewIfNeeded();
  const box = await page
    .locator(".scrub__tick")
    .nth(stop - 1)
    .boundingBox();
  if (box === null) throw new Error("the tick is not laid out");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** A tap on the track at tick `stop`: one press and release, no drag. */
async function tapStop(page: Page, stop: number): Promise<void> {
  const tick = await tickAt(page, stop);
  const box = await area(page).boundingBox();
  if (box === null) throw new Error("the track is not laid out");
  await area(page).click({ position: { x: tick.x - box.x, y: tick.y - box.y } });
}

/** Records every request the page makes to a Google host, stubbed or not. */
function watchGoogle(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (GOOGLE_HOSTS.test(request.url())) seen.push(request.url());
  });
  return seen;
}

test("planning#190 AC4 From opens the picker at full, Enter on a typed match chooses it, focus returns, the toast is announced once", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await endButton(page, "From: Choose station").click();
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "full");
  await expect(combo(page)).toBeFocused();
  await page.keyboard.type("far");
  await expect(page.getByRole("option")).toHaveText(["11FarmgateStop 11 of 16"]);
  await page.keyboard.press("Enter");
  await expect(combo(page)).toHaveCount(0);
  await expect(endButton(page, "From: Farmgate")).toBeFocused();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Origin set to Farmgate");
  await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
  // The sheet is back at half (handoff route-toast), so the toast above it lies fully inside the viewport.
  await expect(page.locator(".app")).toHaveAttribute("data-snap", "half");
  await animationsSettled(page);
  const box = await toast.boundingBox();
  expect(box).not.toBeNull();
  expect(box?.y ?? -1).toBeGreaterThanOrEqual(0);
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeLessThanOrEqual(844);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  // One announcement: the polite status region holds the text once, the visible toast is not a live region.
  await expect(page.locator(".app > output")).toHaveText("Origin set to Farmgate");
  await expect(page.getByRole("status").filter({ hasText: "Origin set to Farmgate" })).toHaveCount(
    1,
  );
  expect(page.url()).toMatch(/\/fare\?from=farmgate$/u);
  // Undo restores the empty From (AC5).
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(endButton(page, "From: Choose station")).toBeVisible();
  await expect(toast).toContainText("Change undone");
});

test("planning#190 AC1 AC8 a linked trip shows the ticket; swap exchanges the ends and turns the icon", async ({
  page,
}) => {
  await open(page, TRIP);
  await expect(ticket(page)).toContainText("8 stops");
  await expect(ticket(page).locator(".ticket__amount")).toHaveText("৳50 50 taka");
  await expect(ticket(page)).toContainText("Towards Motijheel");
  await swap(page).click();
  await expect(endButton(page, "From: Shahbag")).toBeVisible();
  await expect(swap(page)).toHaveAttribute("data-flipped", "");
  await expect(ticket(page)).toContainText("Towards Uttara North");
  const turn = await swap(page).evaluate((node) => getComputedStyle(node).transitionDuration);
  expect(turn).toBe("0.26s");
  // Both ends set: the pair's own page (planning#306).
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
    "/fare/shahbagh/mirpur-11",
  );
});

test("planning#190 AC8 under reduced motion the swap icon does not animate", async ({ page }) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page, TRIP);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  await swap(page).click();
  await expect(swap(page)).toHaveAttribute("data-flipped", "");
  // base.css turns every transition off under reduced motion.
  const turn = await swap(page).evaluate((node) =>
    Number.parseFloat(getComputedStyle(node).transitionDuration),
  );
  expect(turn).toBeLessThan(0.001);
});

test("planning#190 AC10 picking, swapping and unfolding ask no Google host and no /api, and the URL holds only ids", async ({
  page,
}) => {
  const google = watchGoogle(page);
  const api = trackApiRequests(page);
  await open(page);
  await endButton(page, "From: Choose station").click();
  await page.keyboard.type("uttara n");
  await page.keyboard.press("Enter");
  await endButton(page, "To: Choose station").click();
  await page.keyboard.type("motij");
  await page.keyboard.press("Enter");
  await expect(ticket(page)).toContainText("15 stops");
  await page.getByRole("button", { name: "Show 12 more" }).click();
  await swap(page).click();
  await expect(endButton(page, "From: Motijheel")).toBeVisible();
  expect(google).toEqual([]);
  // The shell's web-vitals beacon (ADR-0019) may go to /api/vitals at any moment; it is not this screen's, and
  // nothing else reaches /api. Every /api request, the beacon included, is then checked for a position.
  const paths = api.map(({ url }) => new URL(url).pathname);
  expect(paths.filter((path) => path !== "/api/vitals")).toEqual([]);
  await expectNoCoordinateInApi(page, api);
  const { pathname, search } = new URL(page.url());
  expect(pathname + search).toBe("/fare/motijheel/uttara-north");
});

test("planning#190 AC6 the same station twice warns and offers the destination picker", async ({
  page,
}) => {
  await open(page, "/fare?from=farmgate&to=farmgate");
  const alert = page.getByRole("alert").filter({ hasText: "Same station picked twice" });
  await expect(alert).toBeVisible();
  await expect(ticket(page)).toHaveCount(0);
  await alert.getByRole("button", { name: "Choose destination" }).click();
  await expect(page.getByRole("combobox", { name: "Choose the To station" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(endButton(page, "To: Farmgate")).toBeFocused();
});

/**
 * The shell's own tab stops: the Home link and the nav's tab links (read from the DOM) where links are tabbable,
 * the theme button, the three sheet-handle controls below 768 px, and after the panel the map and its three buttons.
 */
async function shellStops(page: Page): Promise<number> {
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  // planning#195: the palette trigger, a lazy chunk, is one more stop in the controls cluster.
  await triggerReady(page);
  await expect(page.getByRole("button", { name: "Search stations and actions" })).toBeVisible();
  // The skip link (planning#348 m10) and the Home link, then the tabs, where this browser Tabs to links.
  const links = (await linksAreTabbable(page)) ? 2 + (await tabs.count()) : 0;
  const narrow = (await page.evaluate(() => window.innerWidth)) < 768;
  return links + 2 + (narrow ? 3 : 0) + 4;
}

for (const width of [390, 1280]) {
  for (const scheme of ["light", "dark"] as const) {
    test(`planning#190 AC11 keyboard order and axe at ${width} px, ${scheme}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await emulateMedia(page, { colorScheme: scheme });
      await open(page, TRIP);
      expect(await mediaMatches(page, `(prefers-color-scheme: ${scheme})`)).toBe(true);
      // From, To, Swap, the two scrubber handles (planning#191), then the stations list: two station links, "Show 5
      // more", two station links (planning#194: each name links to its Station detail); the ticket has no control;
      // last the fare map grid, one tab stop (planning#191 AC6).
      const links = await linksAreTabbable(page);
      await expectTabReachesEveryControl(page, {
        expected: (await shellStops(page)) + 7 + (links ? 4 : 0),
      });
      await endButton(page, "From: Mirpur 11").focus();
      const order: (readonly ["button" | "link" | "slider" | "application", string])[] = [
        ["button", "To: Shahbag"],
        ["button", "Swap stations"],
        ["slider", "From"],
        ["slider", "To"],
        ...(links
          ? (["Mirpur 11", "Mirpur 10"] as const).map((name) => ["link", name] as const)
          : []),
        ["button", "Show 5 more"],
        ...(links
          ? (["Karwan Bazar", "Shahbag"] as const).map((name) => ["link", name] as const)
          : []),
        ["application", FARE_MAP],
      ];
      for (const [role, name] of order) {
        await page.keyboard.press("Tab");
        await expect(page.getByRole(role, { name, exact: true })).toBeFocused();
      }
      expect((await axeBuilder(page).analyze()).violations).toEqual([]);
      // The picker open is a state of its own.
      await endButton(page, "To: Shahbag").click();
      await expect(combo(page)).toBeFocused();
      expect((await axeBuilder(page).analyze()).violations).toEqual([]);
      await page.keyboard.press("Escape");
    });
  }
}

test("planning#190 AC11 forced colours and the empty state pass axe; the notices pass too", async ({
  page,
}) => {
  await emulateMedia(page, { forcedColors: "active" });
  await open(page);
  await expect(swap(page)).toBeDisabled();
  expect((await axeBuilder(page).analyze()).violations).toEqual([]);
  await fontsLoaded(page);
  await page.goto("/fare?from=farmgate&to=farmgate");
  await screenReady(page);
  await expect(page.getByRole("alert").filter({ hasText: "Same station" })).toBeVisible();
  expect((await axeBuilder(page).analyze()).violations).toEqual([]);
});

test("planning#190 AC11 reduced transparency keeps the screen readable", async ({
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
  await open(page, TRIP);
  expect(await mediaMatches(page, "(prefers-reduced-transparency: reduce)")).toBe(true);
  await expect(ticket(page)).toBeVisible();
  expect((await axeBuilder(page).analyze()).violations).toEqual([]);
});

test("planning#191 AC1 AC4 on the empty screen a tap at stop 5 then at stop 13 sets the trip with no drag", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator(".scrub__hint")).toHaveText("Tap two stops to start");
  await tapStop(page, 5);
  await expect(slider(page, "From")).toHaveAttribute("aria-valuenow", "5");
  await tapStop(page, 13);
  await expect(slider(page, "To")).toHaveAttribute("aria-valuenow", "13");
  await expect(slider(page, "From")).toHaveAttribute("aria-valuenow", "5");
  await expect(page.locator(".scrub__hint")).toHaveText("8 stops");
  await expect(ticket(page)).toContainText("8 stops");
  const to = await slider(page, "To").getAttribute("aria-valuetext");
  await expect(page.locator(".toast")).toContainText(`Destination set to ${to ?? ""}`);
  // Both ends set: the pair's own page, two station ids and no query (planning#306).
  const url = new URL(page.url());
  expect(url.pathname).toMatch(/^\/fare\/[a-z0-9-]+\/[a-z0-9-]+$/u);
  expect(url.search).toBe("");
});

test("planning#191 AC2 slider keys move a handle one stop, one stop back, to stop 1 and to the last stop", async ({
  page,
}) => {
  await open(page, TRIP);
  const from = slider(page, "From");
  await expect(from).toHaveAttribute("aria-valuemax", "16");
  await from.focus();
  for (const [key, now] of [
    ["ArrowRight", "6"],
    ["ArrowLeft", "5"],
    ["Home", "1"],
    ["End", "16"],
  ] as const) {
    await page.keyboard.press(key);
    await expect(from).toHaveAttribute("aria-valuenow", now);
  }
  await expect(from).toHaveAttribute("aria-valuetext", "Motijheel");
  await expect(endButton(page, "From: Motijheel")).toBeVisible();
  await expect(from).toBeFocused();
});

test("planning#191 AC3 a drag released between two ticks snaps to the nearest stop, leaves no inline style and toasts once", async ({
  page,
}) => {
  await open(page, TRIP);
  const to = slider(page, "To");
  await expect(to).toHaveAttribute("aria-valuenow", "13");
  // Press on the To handle itself: `hover` scrolls it in and waits until it stands still, so a late layout change
  // (a font swap, a scrollbar) cannot move the track between measuring a point and pressing on it.
  await area(page).scrollIntoViewIfNeeded();
  await to.hover();
  await page.mouse.down();
  await expect(area(page)).toHaveAttribute("data-dragging", "");
  const start = await tickAt(page, 13);
  const eight = await tickAt(page, 8);
  const nine = await tickAt(page, 9);
  // Past the start of the line first: the handle never leaves stop 1.
  await page.mouse.move(start.x - 2000, start.y, { steps: 4 });
  await expect(to).toHaveAttribute("aria-valuenow", "1");
  // Then three tenths of the way from tick 8 to tick 9: nearer 8.
  await page.mouse.move(eight.x + (nine.x - eight.x) * 0.3, start.y, { steps: 4 });
  await expect(to).toHaveAttribute("aria-valuenow", "8");
  await expect(page.locator(".toast")).toHaveCount(0);
  await page.mouse.up();
  await expect(area(page)).not.toHaveAttribute("data-dragging");
  await expect(to).toHaveAttribute("aria-valuenow", "8");
  await expect(to).toHaveAttribute("data-pos", "7");
  await expect(page.locator(".scrub [style]")).toHaveCount(0);
  const name = await to.getAttribute("aria-valuetext");
  await expect(page.locator(".toast")).toHaveCount(1);
  await expect(page.locator(".toast")).toContainText(`Destination set to ${name ?? ""}`);
  await expect(page.locator(".scrub__hint")).toHaveText("3 stops");
});

test("planning#191 AC4 AC5 the fare map reads each cell aloud as the arrows move; Enter sets the trip and moves the handles", async ({
  page,
}) => {
  await open(page);
  const reading = page.locator('.fare-map [aria-live="polite"]');
  await fareMap(page).focus();
  // planning#348 m6: with no trip the reading is neutral; the first arrow starts from the whole line (row 1, column 16).
  await expect(reading.locator(".fare-map__read")).toHaveText("Choose a trip to see its fare");
  await expect(reading.locator(".fare-map__value")).toHaveCount(0);
  await expect(page.locator(".fare-map__cell[data-active]")).toHaveCount(0);
  await page.keyboard.press("ArrowLeft");
  await expect(reading.locator(".fare-map__read")).toHaveText(
    "Uttara North to Bangladesh Secretariat",
  );
  for (let step = 0; step < 14; step += 1) await page.keyboard.press("ArrowLeft");
  await expect(reading.locator(".fare-map__read")).toHaveText("Uttara North to Uttara North");
  await expect(reading.locator(".fare-map__value")).toHaveText("Same station");
  await expect(page.locator(".fare-map__cell").first()).toHaveAttribute("data-band", "0");
  for (const key of ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight"])
    await page.keyboard.press(key);
  await expect(reading.locator(".fare-map__read")).toHaveText("Uttara South to Pallabi");
  await page.keyboard.press("Enter");
  await expect(endButton(page, "From: Uttara South")).toBeVisible();
  await expect(endButton(page, "To: Pallabi")).toBeVisible();
  await expect(slider(page, "From")).toHaveAttribute("aria-valuenow", "3");
  await expect(slider(page, "To")).toHaveAttribute("aria-valuenow", "4");
  await expect(ticket(page)).toBeVisible();
  await expect(page.locator(".toast")).toContainText("Destination set to Pallabi");
  await expect(fareMap(page)).toBeFocused();
  // The legend reads the lowest and highest fare from the table.
  await expect(page.locator(".fare-map__scale")).toHaveText("৳20 20 taka৳100 100 taka");
});

for (const width of [390, 1280]) {
  test(`planning#364 the fare map head keeps its height across the neutral, same-station and fare readings, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await open(page);
    const head = page.locator(".fare-map__head");
    const height = async (): Promise<number> => (await head.boundingBox())?.height ?? Number.NaN;
    await fareMap(page).focus();
    await expect(head.locator(".fare-map__read")).toHaveText("Choose a trip to see its fare");
    const neutral = await height();
    for (let step = 0; step < 15; step += 1) await page.keyboard.press("ArrowLeft");
    await expect(head.locator(".fare-map__read")).toHaveText("Uttara North to Uttara North");
    expect(await height()).toBe(neutral);
    await page.keyboard.press("ArrowRight");
    await expect(head.locator(".fare-map__read")).toHaveText("Uttara North to Uttara Center");
    await expect(head.locator(".fare-card")).toHaveText("With MRT or Rapid Pass ৳18 18 taka");
    expect(await height()).toBe(neutral);
  });
}

test("planning#191 AC7 under reduced motion the fill and the handles do not animate", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page, TRIP);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  for (const part of [".scrub__fill", ".scrub__handle--from", ".scrub__handle--to"]) {
    const duration = await page
      .locator(part)
      .evaluate((node) => Number.parseFloat(getComputedStyle(node).transitionDuration));
    expect(duration).toBeLessThan(0.001);
  }
});

test("planning#191 AC7 under reduced motion a handle move starts no transition anywhere on the page", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page, TRIP);
  await slider(page, "From").focus();
  // In one turn: the key press, React's commit (a microtask), then the transitions the change started. No rendering
  // update can run in between, so even a 0.01 ms transition is still there to be seen.
  const started = await slider(page, "From").evaluate(async (handle) => {
    handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    for (let turn = 0; turn < 50 && handle.getAttribute("aria-valuenow") !== "6"; turn += 1)
      await Promise.resolve();
    return {
      moved: handle.getAttribute("aria-valuenow"),
      transitions: document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.transitionProperty),
    };
  });
  expect(started).toEqual({ moved: "6", transitions: [] });
});

test("planning#191 AC7 under forced colours the handles differ by shape and the bands stay apart", async ({
  page,
}) => {
  await emulateMedia(page, { forcedColors: "active" });
  await open(page, TRIP);
  expect(await mediaMatches(page, "(forced-colors: active)")).toBe(true);
  const dot = (part: string) =>
    page.locator(part).evaluate((node) => {
      const style = getComputedStyle(node, "::before");
      return { fill: style.backgroundColor, ring: style.borderTopColor };
    });
  const from = await dot(".scrub__handle--from");
  const to = await dot(".scrub__handle--to");
  // From is a hollow ring (fill and ring differ), To is solid in the ring's colour: shape, not hue.
  expect(from.fill).not.toBe(from.ring);
  expect(to.fill).toBe(from.ring);
  const shade = (band: string) =>
    page
      .locator(`.fare-map__cell[data-band="${band}"]`)
      .first()
      .evaluate((node) => getComputedStyle(node).backgroundColor);
  expect(new Set(await Promise.all(["1", "5", "9"].map(shade))).size).toBe(3);
  const same = await page
    .locator('.fare-map__cell[data-band="0"]')
    .first()
    .evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(same).toBe("solid");
  expect((await axeBuilder(page).analyze()).violations).toEqual([]);
});

for (const width of [320, 390, 1280]) {
  test(`planning#303 the scrubber flags stay inside the route card at both termini and between, at ${width} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    for (const trip of [
      "/fare/uttara-north/motijheel",
      "/fare/motijheel/uttara-north",
      "/fare/pallabi/bangladesh-secretariat",
    ]) {
      await open(page, trip);
      await area(page).scrollIntoViewIfNeeded();
      await animationsSettled(page);
      const card = await page.locator(".route").boundingBox();
      if (card === null) throw new Error("the route card is not laid out");
      const flags = page.locator(".scrub__flag");
      await expect(flags).toHaveCount(2);
      for (const flag of await flags.all()) {
        const box = await flag.boundingBox();
        if (box === null) throw new Error("a flag is not laid out");
        expect(box.x, `${trip} left`).toBeGreaterThanOrEqual(card.x);
        expect(box.x + box.width, `${trip} right`).toBeLessThanOrEqual(card.x + card.width);
      }
    }
  });
}
