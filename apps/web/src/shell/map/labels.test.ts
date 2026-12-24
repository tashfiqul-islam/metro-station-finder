import { stationId } from "@metro/core";
import { expect, test } from "vitest";

import { layoutLabels, routeLabels } from "./labels";
import type { Label } from "./labels";
import { lineStops } from "./projection";
import type { LineStop } from "./projection";

const STOPS = lineStops();
const at = (id: string): LineStop => {
  const found = STOPS.find((stop) => stop.id === id);
  if (found === undefined) throw new Error(`no stop ${id}`);
  return found;
};

/** A label's box in screen pixels, for a map of `unit` map units per pixel. */
const rect = (stop: LineStop, label: Label, unit: number) => ({
  left: stop.x / unit + label.x,
  top: stop.y / unit + label.y,
  right: stop.x / unit + label.x + label.width,
  bottom: stop.y / unit + label.y + label.height,
});

function overlapping(unit: number, marked: readonly string[], all: boolean): string[] {
  const labels = layoutLabels(STOPS, marked.map(stationId), all, unit);
  const boxes = [...labels].map(([id, label]) => ({ id, box: rect(at(id), label, unit) }));
  const clashes: string[] = [];
  for (const [index, a] of boxes.entries()) {
    for (const b of boxes.slice(index + 1)) {
      if (
        a.box.left < b.box.right &&
        b.box.left < a.box.right &&
        a.box.top < b.box.bottom &&
        b.box.top < a.box.bottom
      )
        clashes.push(`${a.id} ${b.id}`);
    }
  }
  return clashes;
}

test("METRO-115 with room, the termini and marked stations get pills on their own side, the rest nothing", () => {
  const labels = layoutLabels(STOPS, [stationId("karwan-bazar")], false, 1);
  // Placed in priority order: the marked station first, then the termini.
  expect([...labels.keys()]).toEqual(["karwan-bazar", "uttara-north", "motijheel"].map(stationId));
  expect([...labels.values()].every((label) => label.kind === "pill")).toBe(true);
  expect(labels.get(stationId("karwan-bazar"))?.x).toBe(14);
});

test("METRO-115 from the zoom threshold every other station gets a halo label on its own side", () => {
  const labels = layoutLabels(STOPS, [], true, 1);
  expect(labels.size).toBe(16);
  expect(labels.get(stationId("pallabi"))?.anchor).toBe("start");
  expect(labels.get(stationId("dhaka-university"))?.anchor).toBe("end");
  expect(labels.get(stationId("bangladesh-secretariat"))?.anchor).toBe("middle");
});

test("METRO-115 pills never overlap on a short frame, where the stops are a few pixels apart", () => {
  // 320 x 640 at half: the frame is about 190 px high, so one pixel covers about 4.6 units.
  for (const unit of [3, 4, 4.6, 6, 12]) {
    for (const marked of [
      [],
      ["bangladesh-secretariat"],
      ["pallabi"],
      ["bangladesh-secretariat", "dhaka-university"],
      ["karwan-bazar", "farmgate", "bijoy-sharani"],
    ]) {
      expect(overlapping(unit, marked, false), `unit ${unit} marked ${marked.join()}`).toEqual([]);
    }
  }
});

test("METRO-115 halo labels never overlap either when every station is named", () => {
  for (const unit of [0.8, 1, 1.5, 2, 3]) {
    expect(overlapping(unit, ["karwan-bazar"], true), `unit ${unit}`).toEqual([]);
  }
});

test("METRO-115 a marked station beats a terminus beats the rest: the lower priority moves or is dropped", () => {
  // Secretariat is next to Motijheel. At 12 units a pixel the two are about 4 px apart.
  const labels = layoutLabels(STOPS, [stationId("bangladesh-secretariat")], false, 12);
  const secretariat = labels.get(stationId("bangladesh-secretariat"));
  expect(secretariat?.kind).toBe("pill");
  // The marked station keeps its own side (below); the terminus is on another side or not drawn.
  expect(secretariat?.y).toBe(20);
  expect(labels.get(stationId("motijheel"))?.y).not.toBe(20);
});

test("METRO-115 a label that fits on no side is not drawn: marked stations are kept before the termini", () => {
  // At 400 units a pixel every stop is on the same pixel and a pill has four sides: five pills, four places.
  const marked = ["farmgate", "karwan-bazar", "bijoy-sharani"].map(stationId);
  const labels = layoutLabels(STOPS, marked, false, 400);
  expect(labels.size).toBe(4);
  for (const id of marked) expect(labels.has(id)).toBe(true);
  expect(labels.has(stationId("uttara-north")) && labels.has(stationId("motijheel"))).toBe(false);
});
test("METRO-115 the layout is deterministic: the same input gives the same labels", () => {
  const first = layoutLabels(STOPS, [stationId("farmgate")], false, 4.6);
  const second = layoutLabels(STOPS, [stationId("farmgate")], false, 4.6);
  expect([...second]).toEqual([...first]);
});

const crowdStop = (id: string, name: string, placement: LineStop["placement"]): LineStop => ({
  id: stationId(id),
  name,
  x: 300,
  y: 300,
  terminus: false,
  placement,
});

test("METRO-115 above is the last side tried, for a pill and for a halo label", () => {
  const marked = ["farmgate", "karwan-bazar", "bijoy-sharani"].map(stationId);
  const pills = [...layoutLabels(STOPS, marked, false, 400).values()];
  expect(Math.min(...pills.map((label) => label.y))).toBe(-44);
  // Three marked stations on one spot take the right, left and below of a halo label there: it goes above.
  const crowd = [
    crowdStop("b1", "B1", "right"),
    crowdStop("b2", "B2", "left"),
    crowdStop("b3", "B3", "below"),
  ];
  const labels = layoutLabels(
    [...crowd, crowdStop("halo", "A", "right")],
    crowd.map((s) => s.id),
    true,
    1,
  );
  const halo = labels.get(stationId("halo"));
  expect(halo?.kind).toBe("halo");
  expect(halo?.y).toBe(-20);
  expect(halo?.textY).toBe(-10);
  expect(halo?.anchor).toBe("middle");
});

const ROUTE = {
  station: { x: 200, y: 100 },
  start: { x: 60, y: 300 },
  path: [
    { x: 60, y: 300 },
    { x: 60, y: 100 },
    { x: 200, y: 100 },
  ],
  name: "Dhaka University",
  time: "34 min",
  half: 140,
  above: 200,
  below: 200,
};

test("planning#372 the station's name sits on its outer side and the time beside the route, clear of it and the marks", () => {
  const { name, time } = routeLabels(ROUTE);
  expect(name?.y).toBeLessThan(ROUTE.station.y);
  expect(time).not.toBeNull();
  if (time === null) return;
  const half = { x: time.width / 2, y: time.height / 2 };
  // The route's two straight parts, x = 60 and y = 100: near one of them, over neither.
  expect(Math.min(Math.abs(time.x - 60) - half.x, Math.abs(time.y - 100) - half.y)).toBeLessThan(
    12,
  );
  expect(time.x - half.x > 60 || time.x + half.x < 60 || time.y + half.y < 100).toBe(true);
  expect(time.y - half.y > 100 || time.y + half.y < 100 || time.x + half.x < 60).toBe(true);
  for (const mark of [ROUTE.station, ROUTE.start])
    expect(Math.abs(time.x - mark.x) > half.x || Math.abs(time.y - mark.y) > half.y).toBe(true);
});

test("planning#372 a name near the edge moves in, off the map controls, and stays over its mark", () => {
  const wide = { ...ROUTE, name: "Bangladesh Secretariat" };
  const free = routeLabels({ ...wide, half: 400 }).name?.x;
  const kept = routeLabels({ ...wide, half: 110 }).name?.x;
  expect(free).toBe(200);
  expect(kept).toBeLessThan(200);
  expect(200 - (kept ?? 0)).toBeLessThan((wide.name.length * 7.4) / 2);
});

test("planning#372 a name moves to the other side when the route runs through it", () => {
  const up = [ROUTE.station, { x: 200, y: 20 }, { x: 60, y: 20 }, ROUTE.start];
  expect(routeLabels({ ...ROUTE, path: up }).name?.y).toBeGreaterThan(ROUTE.station.y);
});

test("planning#372 a name leaves the side where the start's mark is, even with the route on the other", () => {
  // The start is right above the station, and the route goes round to it from below.
  const start = { x: 200, y: 68 };
  const path = [
    start,
    { x: 200, y: 20 },
    { x: 300, y: 20 },
    { x: 300, y: 160 },
    { x: 200, y: 160 },
    ROUTE.station,
  ];
  expect(routeLabels({ ...ROUTE, start, path }).name?.y).toBeGreaterThan(ROUTE.station.y);
});

test("planning#372 a name under the lowest end moves above it when Google's logo and terms are there", () => {
  // Upside down: the station is the low end, the route leaves it upwards.
  const low = { ...ROUTE, station: ROUTE.start, start: ROUTE.station };
  expect(routeLabels(low).name?.y).toBeGreaterThan(low.station.y);
  // The route's middle is y = 200 and the station is 100 under it.
  expect(routeLabels({ ...low, below: 120 }).name?.y).toBeLessThan(low.station.y);
});

test("planning#372 a name over the highest end moves under it when the top card is there, and hides with no place at all", () => {
  expect(routeLabels(ROUTE).name?.y).toBeLessThan(ROUTE.station.y);
  // The route's middle is y = 200 and the station is 100 over it.
  expect(routeLabels({ ...ROUTE, above: 120 }).name?.y).toBeGreaterThan(ROUTE.station.y);
  // The start's mark is right under the station and the top card over it.
  const start = { x: 200, y: 132 };
  const shut = { ...ROUTE, start, path: [start, { x: 260, y: 116 }, ROUTE.station], above: 30 };
  expect(routeLabels(shut).name).toBeNull();
  // On a very short map the only free side is along the route itself: the name would hide it.
  const along = [ROUTE.start, { x: 150, y: 130 }, { x: 250, y: 130 }, ROUTE.station];
  expect(routeLabels({ ...ROUTE, path: along, above: 120 }).name).toBeNull();
});

test("planning#372 with no limits (the rider moved the camera) a route of any size keeps its name and time", () => {
  const none = { half: Infinity, above: Infinity, below: Infinity };
  // Zoomed in twice: four times the size, far taller and wider than any frame.
  const zoomed = {
    ...ROUTE,
    station: { x: 800, y: 400 },
    start: { x: 240, y: 1200 },
    path: ROUTE.path.map(({ x, y }) => ({ x: x * 4, y: y * 4 })),
  };
  expect(routeLabels(zoomed).name).toBeNull();
  const { name, time } = routeLabels({ ...zoomed, ...none });
  expect(name).toEqual({ x: 800, y: 370 });
  expect(time).not.toBeNull();
});

test("planning#372 a time that fits nowhere in the free width is not drawn, never put under the map controls", () => {
  expect(routeLabels({ ...ROUTE, half: 110 }).time).not.toBeNull();
  expect(routeLabels({ ...ROUTE, half: 30 }).time).toBeNull();
});

test("planning#372 no time is drawn without a route, or with no place for it clear of the marks", () => {
  expect(routeLabels({ ...ROUTE, path: [] }).time).toBeNull();
  expect(routeLabels({ ...ROUTE, time: null }).time).toBeNull();
  const near = { x: 205, y: 104 };
  expect(routeLabels({ ...ROUTE, start: near, path: [near, ROUTE.station] }).time).toBeNull();
});
