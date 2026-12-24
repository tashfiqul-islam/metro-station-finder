import type { Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import { emulateMedia, expect, screenReady, test } from "./fixtures";
import { installMapsStub, searchForPlace } from "./maps-stub";
import type { FitRecord, MapsStub } from "./maps-stub";

/**
 * A chosen place draws the walking route to its nearest station over the base map, marks both ends and frames them.
 * The stub's projection ignores the camera, so the framing is read from the camera calls.
 */

const ROUTE_TEXT = "15 min walk, about 1.2 km";
/** Google requires this warning wherever a walking route is shown. */
const WALK_WARNING = "Walking routes are in beta and can miss clear sidewalks or paths.";
const marks = (page: Page) => page.locator(".gmap svg.map__marks");

async function chooseMotijheelArea(page: Page): Promise<MapsStub> {
  const stub = await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await searchForPlace(page, "motijheel");
  await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeFocused();
  await expect(page.locator(".dir-summary output")).toContainText(ROUTE_TEXT);
  await expect(page.locator(".line-map svg.map")).toHaveClass(/map--overlay/u);
  return stub;
}

type Bounds = Omit<FitRecord, "room">;

/** The fit button frames the route again; Close then shows the whole line, a fit wider than the walk. */
async function expectRouteThenLine(page: Page, stub: MapsStub, walked: Bounds): Promise<void> {
  let before = (await stub.calls()).fits.length;
  await page.getByRole("button", { name: "Show the route" }).click();
  await expect.poll(async () => (await stub.calls()).fits.length).toBeGreaterThan(before);
  await expect.poll(() => lastFit(stub)).toEqual(walked);
  before = (await stub.calls()).fits.length;
  await page.getByRole("button", { name: "Close directions" }).click();
  await expect.poll(async () => (await stub.calls()).fits.length).toBeGreaterThan(before);
  await expect.poll(async () => (await lastFit(stub))?.north ?? 0).toBeGreaterThan(walked.north);
}

function pointOf(value: unknown): { lat: number; lng: number } {
  if (!isRecord(value) || typeof value["lat"] !== "number" || typeof value["lng"] !== "number")
    throw new Error("the route request has no point");
  return { lat: value["lat"], lng: value["lng"] };
}

/** The walk's extent: the stub's path runs from the route's origin to its destination, bending between them. */
async function walkBounds(stub: MapsStub): Promise<Bounds> {
  const [request] = (await stub.calls()).routes;
  if (!isRecord(request)) throw new Error("no route was asked for");
  const [a, b] = [pointOf(request["origin"]), pointOf(request["destination"])];
  return {
    north: Math.max(a.lat, b.lat),
    south: Math.min(a.lat, b.lat),
    east: Math.max(a.lng, b.lng),
    west: Math.min(a.lng, b.lng),
  };
}

/** What the last `fitBounds` framed, without its room; null before any. */
async function lastFit(stub: MapsStub): Promise<Bounds | null> {
  const last = (await stub.calls()).fits.at(-1);
  if (last === undefined) return null;
  const { room: _room, ...bounds } = last;
  return bounds;
}

test("A chosen place draws the walking route over the base map with Google's warning, marks both ends and frames them", async ({
  page,
}) => {
  const stub = await chooseMotijheelArea(page);
  // The route Google returned: the stub's three points, from the place to the station.
  const walk = marks(page).locator("polyline.map__walk");
  await expect(walk).toHaveCount(1);
  expect((await walk.getAttribute("points"))?.split(" ")).toHaveLength(3);
  // Both ends: the place (not the user's position: no user pin) and the highlighted station.
  await expect(marks(page).locator("circle.map__place")).toHaveCount(1);
  await expect(marks(page).locator("circle.map__me")).toHaveCount(0);
  await expect(marks(page).locator("circle.map__pin--hl")).toHaveCount(1);
  const desc = page.locator(".line-map svg.map desc");
  await expect(desc).toContainText("Highlighted: Motijheel.");
  await expect(desc).toContainText("The place you chose is shown.");
  await expect(desc).toContainText("A dashed walking path is drawn.");
  expect((await stub.calls()).routes).toEqual([
    expect.objectContaining({ fields: ["distanceMeters", "durationMillis", "path"] }),
  ]);
  await expect(page.locator(".dir-summary output")).toHaveText(ROUTE_TEXT);
  const warning = page.getByText(WALK_WARNING, { exact: true });
  await expect(warning).toHaveRole("status");
  await expect(warning).toBeVisible();
  // The camera ends on the walk and both its ends, whatever order the sheet's resize and the route's answer took.
  const walked = await walkBounds(stub);
  await expect.poll(() => lastFit(stub)).toEqual(walked);
  expect((await stub.calls()).camera.at(-1)).toBe("fitBounds");
  await expectRouteThenLine(page, stub, walked);
});

test("Under reduced motion the walk is framed at once, never with an animated fitBounds", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  const stub = await chooseMotijheelArea(page);
  await expect(marks(page).locator("polyline.map__walk")).toHaveCount(1);
  await expect.poll(async () => (await stub.calls()).camera.at(-1)).toBe("moveCamera");
  const { camera } = await stub.calls();
  // Only the new map's first fit may be a fitBounds: it has no earlier view to animate from. On a phone that fit may
  // still be waiting for room when the walk's framing replaces it.
  const fits = camera.filter((call) => call === "fitBounds");
  if ((page.viewportSize()?.width ?? 0) < 768) expect(fits.length).toBeLessThanOrEqual(1);
  else expect(fits).toEqual(["fitBounds"]);
  expect(camera.slice(1)).not.toContain("fitBounds");
});

test("On a 390 x 844 phone every fit of the base map has room, so the camera never leaves Dhaka", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stub = await chooseMotijheelArea(page);
  await expect(marks(page).locator("polyline.map__walk")).toHaveCount(1);
  // The map is made while the search holds the sheet full, which leaves the frame no height. A fit with no room put
  // the real map far north of the line.
  const walked = await walkBounds(stub);
  await expect.poll(() => lastFit(stub)).toEqual(walked);
  await expectRouteThenLine(page, stub, walked);
  const { camera, fits } = await stub.calls();
  expect(camera.filter((call) => call === "fitBounds")).toHaveLength(fits.length);
  for (const { room } of fits) expect(room).toBeGreaterThan(0);
});
