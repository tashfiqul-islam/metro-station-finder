import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { cleanup, render } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import MapLayer from "./MapLayer";
import { NO_OVERLAY } from "./overlay";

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
      }}
    />,
  );
  expect(desc()).toContain("Highlighted: Pallabi.");
  expect(desc()).toContain("Your position is shown.");
  expect(desc()).toContain("Trip from Pallabi to Mirpur 11.");
});
