import { expect, test } from "vitest";

import {
  clampHeight,
  cycleSnap,
  keySnap,
  largerSnap,
  nearestSnap,
  smallerSnap,
  snapHeights,
} from "./sheet";

test("METRO-105 snap heights follow the handoff: 262px, 58 percent, viewport minus 148px", () => {
  expect(snapHeights(844)).toEqual({ peek: 262, half: 490, full: 696 });
});

test("METRO-105 a very short viewport never makes full smaller than peek", () => {
  expect(snapHeights(300).full).toBe(262);
});

// Revision 10, interactions.md "Bottom sheet": clamped between peek (262px) and full; the earlier 120px floor
// let the sheet shrink below its smallest snap.
test("planning#160 a drag is clamped between peek and full, never below peek", () => {
  expect(clampHeight(10, 844)).toBe(262);
  expect(clampHeight(261, 844)).toBe(262);
  expect(clampHeight(262, 844)).toBe(262);
  expect(clampHeight(400, 844)).toBe(400);
  expect(clampHeight(5000, 844)).toBe(696);
});

test("METRO-105 release snaps to the nearest of the three heights", () => {
  expect(nearestSnap(120, 844)).toBe("peek");
  expect(nearestSnap(400, 844)).toBe("half");
  expect(nearestSnap(600, 844)).toBe("full");
  expect(nearestSnap(696, 844)).toBe("full");
  expect(nearestSnap(376, 844)).toBe("peek");
  expect(nearestSnap(377, 844)).toBe("half");
});

test("METRO-105 tapping the grip cycles peek, half, full, peek", () => {
  expect(cycleSnap("peek")).toBe("half");
  expect(cycleSnap("half")).toBe("full");
  expect(cycleSnap("full")).toBe("peek");
});

test("METRO-105 larger and smaller stop at the ends", () => {
  expect(largerSnap("peek")).toBe("half");
  expect(largerSnap("half")).toBe("full");
  expect(largerSnap("full")).toBe("full");
  expect(smallerSnap("full")).toBe("half");
  expect(smallerSnap("half")).toBe("peek");
  expect(smallerSnap("peek")).toBe("peek");
});

test("METRO-105 ArrowUp enlarges, ArrowDown shrinks, other keys do nothing", () => {
  expect(keySnap("ArrowUp", "half")).toBe("full");
  expect(keySnap("ArrowDown", "half")).toBe("peek");
  expect(keySnap("Enter", "half")).toBeNull();
  expect(keySnap("ArrowLeft", "half")).toBeNull();
});

test("METRO-105 without a section nav the full sheet is taller by the reserve of the bar", () => {
  expect(snapHeights(844, true).full).toBe(696);
  expect(snapHeights(844, false).full).toBe(772);
  expect(snapHeights(844, false).half).toBe(490);
  expect(clampHeight(5000, 844, false)).toBe(772);
  expect(clampHeight(5000, 844, true)).toBe(696);
  expect(nearestSnap(750, 844, false)).toBe("full");
  expect(nearestSnap(630, 844, false)).toBe("half");
  expect(nearestSnap(630, 844, true)).toBe("full");
});

test("planning#355 under a floating card the drag model's half matches the capped `--sheet-half`", () => {
  // A directions card ending 180 px down an 844 px phone: 844 - 180 - (84 reserve + 166 map room - 8 card offset)
  // = 422, below 58% (490).
  expect(snapHeights(844, true, 180).half).toBe(422);
  // Without a section nav the reserve is the 8 px side gap: 844 - 180 - 166 = 498, so 58% (490) holds.
  expect(snapHeights(844, false, 180).half).toBe(490);
  // A short card leaves 58%; a tall one never drops half below peek.
  expect(snapHeights(844, true, 60).half).toBe(490);
  expect(snapHeights(640, true, 200).half).toBe(262);
  // A release at 430 px is nearer the capped half than full.
  expect(nearestSnap(430, 844, true, 180)).toBe("half");
});

test("planning#374 a bottom safe area comes off half and full, as it does in shell.css", () => {
  // 844 - 157 (a 102 px card under a 47 px safe area) - (84 + 34 + 166 - 8) = 411.
  expect(snapHeights(844, true, 157, 284, 34)).toEqual({ peek: 284, half: 411, full: 662 });
  expect(clampHeight(5000, 844, true, 284, 34)).toBe(662);
  // Halfway between half (411) and full (662) is 536.5.
  expect(nearestSnap(540, 844, true, 157, 284, 34)).toBe("full");
  expect(nearestSnap(530, 844, true, 157, 284, 34)).toBe("half");
});

test("planning#375 the full height the CSS gives under a floating card limits a drag and moves the middle", () => {
  expect(clampHeight(5000, 844, true, 284, 34, 553)).toBe(553);
  // Halfway between half (411) and full (553) is 482.
  expect(nearestSnap(474, 844, true, 157, 284, 34, 553)).toBe("half");
  expect(nearestSnap(490, 844, true, 157, 284, 34, 553)).toBe("full");
  // Never below the resting height.
  expect(snapHeights(400, true, 110, 262, 0, 190).full).toBe(262);
});

test("planning#372 a taller resting height (the directions view) moves peek, the drag's floor and the nearest snap", () => {
  expect(snapHeights(844, true, 110, 300).peek).toBe(300);
  expect(clampHeight(100, 844, true, 300)).toBe(300);
  expect(nearestSnap(320, 844, true, 110, 300)).toBe("peek");
  // Half never drops below it.
  expect(snapHeights(640, true, 110, 300).half).toBe(300);
});
