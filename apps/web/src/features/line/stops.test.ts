import { stationId } from "@metro/core";
import type { Station } from "@metro/core";
import { expect, test } from "vitest";

import { lineStops } from "./stops";

/** A synthetic line: made-up names and a placeholder coordinate, never a real place. */
const line: Station[] = ["north-end", "middle", "south-end"].map((id) => ({
  id: stationId(id),
  name: id,
  coordinate: { lat: 0, lng: 0 },
  aliases: [],
  maps: { name: "Synthetic", placeId: "synthetic" },
}));

test("planning#192 towards the south end the stations keep dataset order and their own stop numbers", () => {
  expect(
    lineStops(line, "south").map(({ station, stop, terminus }) => [station.id, stop, terminus]),
  ).toEqual([
    ["north-end", 1, true],
    ["middle", 2, false],
    ["south-end", 3, true],
  ]);
});

test("planning#192 towards the north end the order reverses and each station keeps its stop number", () => {
  expect(
    lineStops(line, "north").map(({ station, stop, terminus }) => [station.id, stop, terminus]),
  ).toEqual([
    ["south-end", 3, true],
    ["middle", 2, false],
    ["north-end", 1, true],
  ]);
  // The caller's array is not reordered.
  expect(line.map(({ id }) => id)).toEqual(["north-end", "middle", "south-end"]);
});

test("planning#192 a one-station line is its own terminus; an empty line has no stops", () => {
  expect(lineStops(line.slice(0, 1), "north")).toEqual([
    { station: line[0], stop: 1, terminus: true },
  ]);
  expect(lineStops([], "south")).toEqual([]);
});
