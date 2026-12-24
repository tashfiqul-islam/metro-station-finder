import { expect, test } from "vitest";

import { formatAccuracy, formatEstimate, formatIsoDate, formatMinutes } from "./format";

test("METRO-88 duration is whole minutes and never less than one", () => {
  expect(formatMinutes(900)).toBe("15 min");
  expect(formatMinutes(10)).toBe("1 min");
  expect(formatMinutes(0)).toBe("1 min");
});

test("planning#372 an hour or more reads as hours and minutes", () => {
  expect(formatMinutes(59 * 60)).toBe("59 min");
  expect(formatMinutes(59 * 60 + 40)).toBe("1 hr");
  expect(formatMinutes(3600)).toBe("1 hr");
  expect(formatMinutes(3900)).toBe("1 hr 5 min");
  expect(formatMinutes(2 * 3600 + 60)).toBe("2 hr 1 min");
});

test("METRO-88 ISO dates read as day month year without a time zone shift", () => {
  expect(formatIsoDate("2022-09-08")).toBe("8 September 2022");
  expect(formatIsoDate("2026-11-05")).toBe("5 November 2026");
  expect(formatIsoDate("2026-12-31")).toBe("31 December 2026");
});

test("METRO-103 formatAccuracy: approximate, metres below 1 km, else km, capped at 1000 km", () => {
  expect(formatAccuracy(0)).toBe("about 0 m");
  expect(formatAccuracy(19.6)).toBe("about 20 m");
  expect(formatAccuracy(999.4)).toBe("about 999 m");
  expect(formatAccuracy(999.6)).toBe("about 1 km");
  expect(formatAccuracy(1000)).toBe("about 1 km");
  expect(formatAccuracy(1500)).toBe("about 1.5 km");
  expect(formatAccuracy(1540)).toBe("about 1.5 km");
  expect(formatAccuracy(2000)).toBe("about 2 km");
  expect(formatAccuracy(25_000)).toBe("about 25 km");
  expect(formatAccuracy(999_999)).toBe("about 1,000 km");
  expect(formatAccuracy(1_000_000)).toBe("more than 1,000 km");
  expect(formatAccuracy(1e308)).toBe("more than 1,000 km");
  expect(formatAccuracy(Number.MAX_VALUE)).toBe("more than 1,000 km");
});

test("METRO-113 an estimated distance is rounded: tens of metres under 1 km, one decimal of km above", () => {
  expect(formatEstimate(0.5504)).toBe("550 m");
  expect(formatEstimate(0.0004)).toBe("10 m");
  expect(formatEstimate(0)).toBe("10 m");
  expect(formatEstimate(0.9949)).toBe("990 m");
  expect(formatEstimate(1.1)).toBe("1.1 km");
  expect(formatEstimate(1.234)).toBe("1.2 km");
  expect(formatEstimate(18.26)).toBe("18.3 km");
});

test("planning#336 a distance of a thousand km or more keeps a thousands separator", () => {
  expect(formatEstimate(13_093.3)).toBe("13,093.3 km");
  expect(formatEstimate(1000)).toBe("1,000.0 km");
  expect(formatEstimate(999.96)).toBe("1,000.0 km");
});

test("METRO-113 a distance that rounds up to 1 km reads as kilometres, never 1000 m", () => {
  expect(formatEstimate(0.996)).toBe("1.0 km");
});

test("METRO-113 a distance that is not a number gives no figure, never NaN", () => {
  expect(formatEstimate(Number.NaN)).toBe("");
  expect(formatEstimate(Infinity)).toBe("");
});
