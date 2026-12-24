import { expect, test } from "vitest";

import { syntheticStation } from "../../../test-support/synthetic-line";
import { keyStop, nearerEnd, stationAt, stopAt, trackFraction } from "./scrub";

const line = ["north-end", "middle", "south-end"].map((id) => syntheticStation(id));

test("a pointer's x is a fraction of the track, clamped to it; a track with no width reads as its start", () => {
  expect(trackFraction(150, 100, 200)).toBe(0.25);
  expect(trackFraction(40, 100, 200)).toBe(0);
  expect(trackFraction(900, 100, 200)).toBe(1);
  expect(trackFraction(150, 100, 0)).toBe(0);
});

test("a fraction snaps to the nearest of the stops", () => {
  // Ten stops: a stop every ninth of the track.
  expect(stopAt(0, 10)).toBe(0);
  expect(stopAt(1, 10)).toBe(9);
  expect(stopAt(4.4 / 9, 10)).toBe(4);
  expect(stopAt(4.6 / 9, 10)).toBe(5);
});

test("the pointer grabs the nearer handle; a tie goes to From", () => {
  expect(nearerEnd(2, 1, 8)).toBe("from");
  expect(nearerEnd(7, 1, 8)).toBe("to");
  expect(nearerEnd(4.5, 1, 8)).toBe("from");
  expect(nearerEnd(3, 3, 3)).toBe("from");
  // From may sit south of To (a northbound trip).
  expect(nearerEnd(7, 8, 1)).toBe("from");
});

test("slider keys: Right and Up one on, Left and Down one back, Home and End the termini, never off the line", () => {
  expect(keyStop("ArrowRight", 3, 10)).toBe(4);
  expect(keyStop("ArrowUp", 3, 10)).toBe(4);
  expect(keyStop("ArrowLeft", 3, 10)).toBe(2);
  expect(keyStop("ArrowDown", 3, 10)).toBe(2);
  expect(keyStop("Home", 3, 10)).toBe(0);
  expect(keyStop("End", 3, 10)).toBe(9);
  expect(keyStop("ArrowRight", 9, 10)).toBe(9);
  expect(keyStop("ArrowLeft", 0, 10)).toBe(0);
  expect(keyStop("Tab", 3, 10)).toBeNull();
});

test("a stop names its station; a stop off the line throws", () => {
  expect(stationAt(line, 1).id).toBe("middle");
  expect(() => stationAt(line, 3)).toThrow(RangeError);
});
