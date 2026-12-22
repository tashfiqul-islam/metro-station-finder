import { expect, test } from "vitest";

import { baselineDataset } from "../stations/dataset.ts";
import { DHAKA_AREA, isInDhakaArea, mayReachDhakaArea } from "./dhaka-area.ts";

test("planning#336 every station of the baseline dataset is inside the Dhaka area", () => {
  for (const { coordinate } of baselineDataset.stations)
    expect(isInDhakaArea(coordinate)).toBe(true);
});

test("planning#336 the box edges are inside, and a step past any edge is outside", () => {
  const { north, south, east, west } = DHAKA_AREA;
  const midLat = (north + south) / 2;
  const midLng = (east + west) / 2;
  for (const point of [
    { lat: north, lng: midLng },
    { lat: south, lng: midLng },
    { lat: midLat, lng: east },
    { lat: midLat, lng: west },
  ])
    expect(isInDhakaArea(point)).toBe(true);
  const step = 0.001;
  for (const point of [
    { lat: north + step, lng: midLng },
    { lat: south - step, lng: midLng },
    { lat: midLat, lng: east + step },
    { lat: midLat, lng: west - step },
  ])
    expect(isInDhakaArea(point)).toBe(false);
});

test("planning#336 a synthetic point in the open ocean and an invalid point are outside", () => {
  expect(isInDhakaArea({ lat: 0, lng: -30 })).toBe(false);
  expect(isInDhakaArea({ lat: Number.NaN, lng: Number.NaN })).toBe(false);
});

test("planning#336 the area is a frozen box, south of north and west of east", () => {
  expect(Object.isFrozen(DHAKA_AREA)).toBe(true);
  expect(DHAKA_AREA.south).toBeLessThan(DHAKA_AREA.north);
  expect(DHAKA_AREA.west).toBeLessThan(DHAKA_AREA.east);
});

test("planning#337 a point inside the area reaches it at any known radius, zero included", () => {
  expect(mayReachDhakaArea({ lat: 23.8, lng: 90.4 }, 0)).toBe(true);
  expect(mayReachDhakaArea({ lat: DHAKA_AREA.north, lng: 90.4 }, 0)).toBe(true);
});

test("planning#337 a point outside reaches the area only when the accuracy radius covers the gap to the box", () => {
  // 0.01 degrees of latitude is about 1,112 m.
  const north = { lat: DHAKA_AREA.north + 0.01, lng: 90.4 };
  expect(mayReachDhakaArea(north, 1_200)).toBe(true);
  expect(mayReachDhakaArea(north, 1_000)).toBe(false);
  const west = { lat: 23.8, lng: DHAKA_AREA.west - 0.01 };
  // 0.01 degrees of longitude at 23.8 degrees north is about 1,017 m.
  expect(mayReachDhakaArea(west, 1_100)).toBe(true);
  expect(mayReachDhakaArea(west, 950)).toBe(false);
  // Past a corner the gap is to the corner itself: about 1,112 m north and 1,017 m east, so about 1,507 m.
  const corner = { lat: DHAKA_AREA.north + 0.01, lng: DHAKA_AREA.east + 0.01 };
  expect(mayReachDhakaArea(corner, 1_550)).toBe(true);
  expect(mayReachDhakaArea(corner, 1_450)).toBe(false);
});

test("planning#337 a synthetic point in the open ocean is outside even with a 25 km radius", () => {
  expect(mayReachDhakaArea({ lat: 0, lng: -30 }, 25_000)).toBe(false);
});

test("planning#337 an unknown radius judges the point alone, and an invalid point is outside", () => {
  const north = { lat: DHAKA_AREA.north + 0.01, lng: 90.4 };
  for (const radius of [undefined, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    expect(mayReachDhakaArea(north, radius)).toBe(false);
    expect(mayReachDhakaArea({ lat: 23.8, lng: 90.4 }, radius)).toBe(true);
  }
  expect(mayReachDhakaArea({ lat: Number.NaN, lng: Number.NaN }, 25_000)).toBe(false);
});
