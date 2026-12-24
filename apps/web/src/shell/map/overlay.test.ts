import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { expect, test } from "vitest";

import { NO_OVERLAY, sameOverlay } from "./overlay";
import type { MapOverlay } from "./overlay";

/** A known station id, typed; throws on a typo, so a fixture never names a station the line lacks. */
const stationId = (raw: string): StationId => {
  if (!isKnownStationId(raw)) throw new Error(`not a station id: ${raw}`);
  return raw;
};
const pallabi = stationId("pallabi");
const mirpur11 = stationId("mirpur-11");

const full: MapOverlay = {
  highlighted: [pallabi, mirpur11],
  position: { lat: 12.34, lng: 56.78 },
  trip: { from: pallabi, to: mirpur11 },
  walk: { origin: { lat: 12.34, lng: 56.78 }, path: [] },
};

test("METRO-177 overlays that draw the same thing are the same, whatever their identity", () => {
  expect(sameOverlay(NO_OVERLAY, { highlighted: [], position: null, trip: null, walk: null })).toBe(
    true,
  );
  expect(sameOverlay(full, { ...full, highlighted: [...full.highlighted] })).toBe(true);
});

test("METRO-177 any drawn difference makes overlays differ", () => {
  for (const other of [
    { ...full, highlighted: [pallabi] },
    { ...full, highlighted: [mirpur11, pallabi] },
    { ...full, position: null },
    { ...full, position: { lat: 12.34, lng: 56.79 } },
    { ...full, position: { lat: 12.35, lng: 56.78 } },
    { ...full, trip: null },
    { ...full, trip: { from: mirpur11, to: mirpur11 } },
    { ...full, trip: { from: pallabi, to: pallabi } },
    { ...full, walk: null },
    { ...full, walk: { origin: { lat: 12.34, lng: 56.79 }, path: full.walk?.path ?? [] } },
    { ...full, walk: { origin: { lat: 12.35, lng: 56.78 }, path: full.walk?.path ?? [] } },
    {
      ...full,
      walk: { origin: { lat: 12.34, lng: 56.78 }, path: full.walk?.path ?? [], time: "9 min" },
    },
    {
      ...full,
      walk: { origin: { lat: 12.34, lng: 56.78 }, path: full.walk?.path ?? [], reversed: true },
    },
    // A new route answer is a new array, even with the same points.
    { ...full, walk: { origin: { lat: 12.34, lng: 56.78 }, path: [] } },
  ] satisfies MapOverlay[]) {
    expect(sameOverlay(full, other)).toBe(false);
    expect(sameOverlay(other, full)).toBe(false);
  }
});
