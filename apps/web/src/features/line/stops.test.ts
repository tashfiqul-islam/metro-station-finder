import { expect, test } from "vitest";

import { syntheticStation } from "../../../test-support/synthetic-line";
import { lineStops } from "./stops";

const line = ["north-end", "middle", "south-end"].map((id) => syntheticStation(id));

test("towards the south end the stations keep dataset order and their own stop numbers", () => {
  expect(
    lineStops(line, "south").map(({ station, stop, terminus }) => [station.id, stop, terminus]),
  ).toEqual([
    ["north-end", 1, true],
    ["middle", 2, false],
    ["south-end", 3, true],
  ]);
});

test("towards the north end the order reverses and each station keeps its stop number", () => {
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

test("a one-station line is its own terminus; an empty line has no stops", () => {
  expect(lineStops(line.slice(0, 1), "north")).toEqual([
    { station: line[0], stop: 1, terminus: true },
  ]);
  expect(lineStops([], "south")).toEqual([]);
});
