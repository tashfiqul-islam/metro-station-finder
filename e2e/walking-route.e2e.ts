import type { Page } from "@playwright/test";

import { emulateMedia, expect, screenReady, test } from "./fixtures";
import { installMapsStub, searchForPlace } from "./maps-stub";
import type { MapsStub } from "./maps-stub";

/**
 * planning#345: a chosen place draws the walking route to its nearest station over the base map, marks both ends and
 * frames them, with the Maps stub in place of Google. The stub's projection ignores the camera, so the framing is
 * read from the camera calls; how the real map frames the walk only a check by hand against real Google shows.
 */

const ROUTE_TEXT = "about 1.2 km, 15 min · est.";
const marks = (page: Page) => page.locator(".gmap svg.map__marks");

async function chooseMotijheelArea(page: Page): Promise<MapsStub> {
  const stub = await installMapsStub(page);
  await page.goto("/");
  await screenReady(page);
  await searchForPlace(page, "motijheel");
  await expect(page.getByRole("heading", { level: 2, name: "Motijheel" })).toBeFocused();
  await expect(page.getByText(ROUTE_TEXT)).toBeVisible();
  await expect(page.locator(".line-map svg.map")).toHaveClass(/map--overlay/u);
  return stub;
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
  // The new map's fit of the line, then the walk framed on Google's camera.
  const { camera, routes } = await stub.calls();
  expect(camera[0]).toBe("fitBounds");
  expect(camera.length).toBeGreaterThan(1);
  expect(camera.at(-1)).toBe("fitBounds");
  expect(routes).toEqual([
    expect.objectContaining({ fields: ["distanceMeters", "durationMillis", "path"] }),
  ]);
  // Show whole line still shows the whole line.
  await page.getByRole("button", { name: "Show whole line" }).click();
  await expect.poll(async () => (await stub.calls()).camera.length).toBe(camera.length + 1);
});

test("planning#345 under reduced motion the walk is framed at once, never with an animated fitBounds", async ({
  page,
}) => {
  await emulateMedia(page, { reducedMotion: "reduce" });
  const stub = await chooseMotijheelArea(page);
  await expect(marks(page).locator("polyline.map__walk")).toHaveCount(1);
  const { camera } = await stub.calls();
  // Only the new map's first fit may be a fitBounds: it has no earlier view to animate from. On a phone the map is
  // made under a full sheet, so that fit waits for room and the walk's framing replaces it (planning#347).
  expect(camera.slice(1)).not.toContain("fitBounds");
  expect(camera.at(-1)).toBe("moveCamera");
});

test("planning#347 on a 390 x 844 phone every fit of the base map has room, so the camera never leaves Dhaka", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const stub = await chooseMotijheelArea(page);
  await expect(marks(page).locator("polyline.map__walk")).toHaveCount(1);
  // The map is made while the search holds the sheet full, which leaves the frame no height. A fit then would be
  // Google's fit with no room, which on the live map centred about 5 degrees north of the line.
  const before = (await stub.calls()).fitRooms.length;
  // Show whole line fits the line with room too. Fits may still arrive as the route answers (more on WebKit), so the
  // test waits for one more fit, then checks every fit so far.
  await page.getByRole("button", { name: "Show whole line" }).click();
  await expect.poll(async () => (await stub.calls()).fitRooms.length).toBeGreaterThan(before);
  const { camera, fitRooms } = await stub.calls();
  expect(camera.filter((call) => call === "fitBounds")).toHaveLength(fitRooms.length);
  for (const room of fitRooms) expect(room).toBeGreaterThan(0);
});
