import { baselineDataset, isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import MapLayer from "./MapLayer";
import { NO_OVERLAY } from "./overlay";
import { viewBoxOf, FIT } from "./view";

/** A known station id, typed; throws on a typo, so a fixture never names a station the line lacks. */
const stationId = (raw: string): StationId => {
  if (!isKnownStationId(raw)) throw new Error(`not a station id: ${raw}`);
  return raw;
};

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const desc = (): string => document.querySelector(".line-map svg desc")?.textContent ?? "";

test("METRO-177 an empty overlay draws the line only", () => {
  render(<MapLayer overlay={NO_OVERLAY} />);
  expect(desc()).toBe(
    "All 16 stations from Uttara North to Motijheel. The station list after the map names every station as text.",
  );
});

test("METRO-177 the overlay's highlights, user pin and trip are drawn on the line map", () => {
  render(
    <MapLayer
      overlay={{
        highlighted: [stationId("pallabi")],
        position: { lat: 12.34, lng: 56.78 },
        trip: { from: stationId("pallabi"), to: stationId("mirpur-11") },
        walk: null,
      }}
    />,
  );
  expect(desc()).toContain("Highlighted: Pallabi.");
  expect(desc()).toContain("Your position is shown.");
  expect(desc()).toContain("Trip from Pallabi to Mirpur 11.");
});

test("planning#345 a chosen place's walk is drawn and framed on the schematic; the whole line returns when it goes", () => {
  const pallabi = baselineDataset.stations.find((station) => station.id === "pallabi");
  if (pallabi === undefined) throw new Error("no Pallabi");
  // A synthetic place, never a real address.
  const origin = { lat: 23.8, lng: 90.4 };
  const overlay = {
    highlighted: [stationId("pallabi")],
    position: null,
    trip: null,
    walk: { origin, path: [origin, pallabi.coordinate] },
  };
  const { rerender } = render(<MapLayer overlay={overlay} />);
  expect(desc()).toContain("The place you chose is shown.");
  expect(desc()).toContain("A dashed walking path is drawn.");
  expect(desc()).not.toContain("Your position is shown.");
  expect(document.querySelectorAll(".map__walk")).toHaveLength(1);
  // The place is marked without the device position's pulse.
  expect(document.querySelectorAll(".map__place")).toHaveLength(1);
  expect(document.querySelector(".map__me")).toBeNull();
  expect(document.querySelector(".map__me-pulse")).toBeNull();
  const svg = document.querySelector(".line-map svg");
  const framed = svg?.getAttribute("viewBox");
  expect(framed).not.toBe(viewBoxOf(FIT));
  rerender(<MapLayer overlay={NO_OVERLAY} />);
  expect(svg?.getAttribute("viewBox")).toBe(viewBoxOf(FIT));
  expect(document.querySelector(".map__walk")).toBeNull();
});

test("planning#345 a device fix's walk marks the position once, with its pulse, and no place", () => {
  const origin = { lat: 23.8, lng: 90.4 };
  render(
    <MapLayer
      overlay={{
        highlighted: [stationId("pallabi")],
        position: origin,
        trip: null,
        walk: { origin, path: [] },
      }}
    />,
  );
  expect(desc()).toContain("Your position is shown.");
  expect(desc()).not.toContain("The place you chose is shown.");
  // No route yet (or it failed): no path, the two ends still framed.
  expect(desc()).not.toContain("walking path");
  expect(document.querySelectorAll(".map__me")).toHaveLength(1);
  expect(document.querySelectorAll(".map__me-pulse")).toHaveLength(1);
  expect(document.querySelector(".map__place")).toBeNull();
  expect(document.querySelector(".line-map svg")?.getAttribute("viewBox")).not.toBe(viewBoxOf(FIT));
});
