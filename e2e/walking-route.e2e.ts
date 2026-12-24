import type { Page } from "@playwright/test";

import { isRecord } from "../scripts/lib/guards";
import { emulateMedia, expect, screenReady, test } from "./fixtures";
import { installMapsStub, searchForPlace } from "./maps-stub";
import type { FitRecord, MapsStub } from "./maps-stub";

/**
 * planning#345: a chosen place draws the walking route to its nearest station over the base map, marks both ends and
 * frames them, with the Maps stub in place of Google. The stub's projection ignores the camera, so the framing is
 * read from the camera calls; how the real map frames the walk only a check by hand against real Google shows.
 */

const ROUTE_TEXT = "15 min walk · about 1.2 km · est.";
/** planning#354: Google's Routes reference requires this warning wherever a walking route is shown. */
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

/**
 * planning#355: in the directions view the fit button frames the route again ("Show the route"); Close shows the whole
 * line, a new fit wider than the walk. Each fit has room.
 */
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

test("planning#345 a chosen place draws the walking route over the base map, marks both ends and frames them", async ({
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
  // The camera ends on the walk and both its ends, whatever order the sheet's resize and the route's answer took
  // (planning#347: on a phone the map's first fit waits for room, and the walk's framing replaces it).
  const walked = await walkBounds(stub);
  await expect.poll(() => lastFit(stub)).toEqual(walked);
  expect((await stub.calls()).camera.at(-1)).toBe("fitBounds");
  await expectRouteThenLine(page, stub, walked);
});

test("planning#354 the walking route carries Google's beta warning, visible and in the same status as the estimate", async ({
  page,
}) => {
  await chooseMotijheelArea(page);
  const status = page.locator(".dir-summary output");
  await expect(status).toHaveRole("status");
  await expect(status).toHaveText(`${ROUTE_TEXT} ${WALK_WARNING}`);
  await expect(status.getByText(WALK_WARNING, { exact: true })).toBeVisible();
});

test("planning#345 under reduced motion the walk is framed at once, never with an animated fitBounds", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  const stub = await chooseMotijheelArea(page);
  await expect(marks(page).locator("polyline.map__walk")).toHaveCount(1);
  await expect.poll(async () => (await stub.calls()).camera.at(-1)).toBe("moveCamera");
  const { camera } = await stub.calls();
  // Only the new map's first fit is a fitBounds: it has no earlier view to animate from. Since planning#353 the map is
  // made when the app opens, so on a phone (below 768 px) that first fit lands before the search's full sheet or, when
  // the search comes first, waits for room and the walk's framing, at once, replaces it (planning#347). No later call
  // is a fitBounds either way.
  const fits = camera.filter((call) => call === "fitBounds");
  if ((page.viewportSize()?.width ?? 0) < 768) expect(fits.length).toBeLessThanOrEqual(1);
  else expect(fits).toEqual(["fitBounds"]);
  expect(camera.slice(1)).not.toContain("fitBounds");
});

test("planning#347 on a 390 x 844 phone every fit of the base map has room, so the camera never leaves Dhaka", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stub = await chooseMotijheelArea(page);
  await expect(marks(page).locator("polyline.map__walk")).toHaveCount(1);
  // The map is made while the search holds the sheet full, which leaves the frame no height. A fit then would be
  // Google's fit with no room; live QA observed the map centred about 5 degrees north of the line after one (observed,
  // not reproduced here).
  const walked = await walkBounds(stub);
  await expect.poll(() => lastFit(stub)).toEqual(walked);
  await expectRouteThenLine(page, stub, walked);
  const { camera, fits } = await stub.calls();
  expect(camera.filter((call) => call === "fitBounds")).toHaveLength(fits.length);
  for (const { room } of fits) expect(room).toBeGreaterThan(0);
});
