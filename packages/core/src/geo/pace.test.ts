import { expect, test } from "vitest";

import { isWalkingPace, SLOWER_PACE_FACTOR, walkingSeconds } from "./pace.ts";

test("planning#193 Slower multiplies a walking time by 1.6; Normal keeps it", () => {
  expect(SLOWER_PACE_FACTOR).toBe(1.6);
  expect(walkingSeconds(600, "normal")).toBe(600);
  expect(walkingSeconds(600, "slower")).toBe(960);
  expect(walkingSeconds(0, "slower")).toBe(0);
});

test("planning#193 the rule scales the provider's seconds and does not round: the caller rounds once, after", () => {
  // 449 s is 7.48 min (7 when rounded first, then 11.2); scaled first it is 718.4 s, which rounds to 12 min.
  expect(walkingSeconds(449, "slower")).toBeCloseTo(718.4, 9);
  expect(walkingSeconds(449.5, "normal")).toBe(449.5);
});

test("planning#193 isWalkingPace accepts exactly the two paces", () => {
  for (const value of ["normal", "slower"]) expect(isWalkingPace(value)).toBe(true);
  for (const value of ["", "Normal", "fast", null, undefined, 1.6, {}])
    expect(isWalkingPace(value)).toBe(false);
});
