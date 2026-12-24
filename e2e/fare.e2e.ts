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
} from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable, shellStops } from "./keyboard";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/** Route and fare asks Google nothing and calls no `/api`; only station ids reach the address. */
/** A shared trip link. */
const TRIP = "/fare/mirpur-11/shahbagh";

async function open(page: Page, path = "/fare"): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await screenReady(page);
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  // The map layer is a lazy chunk; its four tab stops must be there before any control count.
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

test("Choosing the From station by keyboard returns focus, announces it once and can be undone", async ({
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
  // The sheet is back at half, so the toast above it lies fully inside the viewport.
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
  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(endButton(page, "From: Choose station")).toBeVisible();
  await expect(toast).toContainText("Change undone");
});

test("A linked trip shows the ticket, and swap exchanges the ends and turns the icon", async ({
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
  expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(
    "/fare/shahbagh/mirpur-11",
  );
});

test("Picking, swapping and unfolding ask no Google host and no /api, and the address holds only ids", async ({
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
  // The web-vitals beacon may go to /api/vitals at any moment; nothing else may reach /api.
  const paths = api.map(({ url }) => new URL(url).pathname);
  expect(paths.filter((path) => path !== "/api/vitals")).toEqual([]);
  await expectNoCoordinateInApi(page, api);
  const { pathname, search } = new URL(page.url());
  expect(pathname + search).toBe("/fare/motijheel/uttara-north");
});

test("The same station twice warns and offers the destination picker", async ({ page }) => {
  await open(page, "/fare?from=farmgate&to=farmgate");
  const alert = page.getByRole("alert").filter({ hasText: "Same station picked twice" });
  await expect(alert).toBeVisible();
  await expect(ticket(page)).toHaveCount(0);
  await alert.getByRole("button", { name: "Choose destination" }).click();
  await expect(page.getByRole("combobox", { name: "Choose the To station" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(endButton(page, "To: Farmgate")).toBeFocused();
});

for (const { width, scheme } of [
  { width: 390, scheme: "dark" },
  { width: 1280, scheme: "light" },
] as const) {
  test(`Tab follows the trip's order and axe passes at ${width} px in ${scheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await emulateMedia(page, { colorScheme: scheme });
    await open(page, TRIP);
    expect(await mediaMatches(page, `(prefers-color-scheme: ${scheme})`)).toBe(true);
    // Seven controls, and four station links where this browser Tabs to links.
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
    // The open picker is a state of its own; the fixture scans it when the test ends.
    await endButton(page, "To: Shahbag").click();
    await expect(combo(page)).toBeFocused();
  });
}

test("Under forced colours the empty screen and the same-station warning pass axe", async ({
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
});

test("Under reduced transparency a trip passes axe", async ({ page, browserName }) => {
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
});

test("On the empty screen a tap at stop 5 then at stop 13 sets the trip", async ({ page }) => {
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
  // Both ends set: the pair's own page, two station ids and no query.
  const url = new URL(page.url());
  expect(url.pathname).toMatch(/^\/fare\/[a-z0-9-]+\/[a-z0-9-]+$/u);
  expect(url.search).toBe("");
});

test("A drag released between two ticks snaps to the nearest stop, leaves no inline style and toasts once", async ({
  page,
}) => {
  await open(page, TRIP);
  const to = slider(page, "To");
  await expect(to).toHaveAttribute("aria-valuenow", "13");
  // `hover` waits until the handle stands still, so a late layout change cannot move the track before the press.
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

test("The fare map reads each cell as the arrows move, and Enter sets the trip and moves the handles", async ({
  page,
}) => {
  await open(page);
  const reading = page.locator('.fare-map [aria-live="polite"]');
  await fareMap(page).focus();
  // With no trip the reading is neutral; the first arrow starts from the whole line (row 1, column 16).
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
  test(`The fare map head keeps its height across its three readings at ${width} px`, async ({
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

test("Under reduced motion the scrubber, its handles and the swap icon do not animate", async ({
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
  await swap(page).click();
  await expect(swap(page)).toHaveAttribute("data-flipped", "");
  const turn = await swap(page).evaluate((node) =>
    Number.parseFloat(getComputedStyle(node).transitionDuration),
  );
  expect(turn).toBeLessThan(0.001);
});

test("Under forced colours the handles differ by shape and the bands stay apart", async ({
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
});

for (const width of [320, 390, 1280]) {
  test(`The scrubber flags stay inside the route card at both ends of the line at ${width} px`, async ({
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
