import { expect, test } from "vitest";

import { baselineDataset } from "../stations/dataset.ts";
import { DHAKA_AREA, isInDhakaArea } from "./dhaka-area.ts";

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
