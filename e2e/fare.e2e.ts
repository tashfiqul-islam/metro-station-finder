import type { Locator, Page } from "@playwright/test";

import {
  GOOGLE_HOSTS,
  animationsSettled,
  axeBuilder,
  emulateMedia,
  expect,
  mediaMatches,
  test,
} from "./fixtures";
import { expectTabReachesEveryControl, linksAreTabbable } from "./keyboard";
import { expectNoCoordinateInApi, installMapsStub, trackApiRequests } from "./maps-stub";

/**
 * planning#190: Route and fare in the real build with the enforced CSP and the Maps stub. The screen asks Google
 * nothing and calls no `/api`: stations and fares are bundled. Only station ids reach the URL.
 */
const TRIP = "/fare?from=mirpur-11&to=shahbagh";

async function open(page: Page, path = "/fare"): Promise<void> {
  await installMapsStub(page);
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1, name: "Route and fare" })).toBeVisible();
  // The map layer is its own lazy chunk; its four tab stops must be there before any control count.
  await expect(
    page.getByRole("application", { name: "Schematic map of MRT Line 6", exact: true }),
  ).toBeVisible();
}

const endButton = (page: Page, name: string): Locator =>
  page.getByRole("button", { name, exact: true });
const combo = (page: Page): Locator => page.getByRole("combobox");
const swap = (page: Page): Locator => page.getByRole("button", { name: "Swap stations" });
const ticket = (page: Page): Locator => page.getByRole("region", { name: "Single journey" });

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
  expect(new URL(page.url()).search).toBe("?from=shahbagh&to=mirpur-11");
});

test("planning#190 AC8 under reduced motion the swap icon does not animate", async ({ page }) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  await open(page, TRIP);
  expect(await mediaMatches(page, "(prefers-reduced-motion: reduce)")).toBe(true);
  await swap(page).click();
  await expect(swap(page)).toHaveAttribute("data-flipped", "");
  // base.css cuts every transition to 0.01 ms under reduced motion.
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
  expect(new URL(page.url()).search).toBe("?from=motijheel&to=uttara-north");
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
  await expect(page.getByRole("button", { name: "Search stations and actions" })).toBeVisible();
  const links = (await linksAreTabbable(page)) ? 1 + (await tabs.count()) : 0;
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
      // From, To, Swap, then the stations list: two station links, "Show 5 more", two station links (planning#194:
      // each name links to its Station detail); the ticket has no control.
      const links = await linksAreTabbable(page);
      await expectTabReachesEveryControl(page, {
        expected: (await shellStops(page)) + 4 + (links ? 4 : 0),
      });
      await endButton(page, "From: Mirpur 11").focus();
      const order: (readonly ["button" | "link", string])[] = [
        ["button", "To: Shahbag"],
        ["button", "Swap stations"],
        ...(links
          ? (["Mirpur 11", "Mirpur 10"] as const).map((name) => ["link", name] as const)
          : []),
        ["button", "Show 5 more"],
        ...(links
          ? (["Karwan Bazar", "Shahbag"] as const).map((name) => ["link", name] as const)
          : []),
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
  await page.goto("/fare?from=farmgate&to=farmgate");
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
