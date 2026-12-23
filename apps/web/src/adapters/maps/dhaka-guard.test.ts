import { DHAKA_AREA } from "@metro/core";
import { expect, test } from "vitest";

import { requireDhakaBox, requireInDhaka } from "./dhaka-guard";

test("planning#358 the Dhaka box itself passes; a box reaching outside is refused", () => {
  expect(() => requireDhakaBox(DHAKA_AREA)).not.toThrow();
  expect(() => requireDhakaBox({ ...DHAKA_AREA, north: DHAKA_AREA.north + 1 })).toThrow(
    "Outside the Dhaka area",
  );
});

test("planning#355 an inverted box is refused, though both its corners are inside", () => {
  const { north, south, east, west } = DHAKA_AREA;
  expect(() => requireDhakaBox({ north, south, east: west, west: east })).toThrow(
    "Not an area box",
  );
  expect(() => requireDhakaBox({ north: south, south: north, east, west })).toThrow(
    "Not an area box",
  );
});

test("planning#358 every point must be inside", () => {
  expect(() => requireInDhaka({ lat: 23.75, lng: 90.39 })).not.toThrow();
  expect(() => requireInDhaka({ lat: 23.75, lng: 90.39 }, { lat: 0, lng: -30 })).toThrow(
    "Outside the Dhaka area",
  );
});
