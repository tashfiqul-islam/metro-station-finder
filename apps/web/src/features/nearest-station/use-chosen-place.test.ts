import type { Coordinate } from "@metro/core";
import * as Core from "@metro/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { useChosenPlace } from "./use-chosen-place";
import type { LocationOutcome } from "./use-location-outcome";
import { useLocationOutcome } from "./use-location-outcome";

/** A synthetic point near the last station of the baseline dataset. */
const NEAR_MOTIJHEEL: Coordinate = { lat: 23.728, lng: 90.419 };
const PLACE = { id: "sample", name: "Sample Place", detail: "", range: null };

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function choose(location: Coordinate) {
  const onLocation = vi.fn<(outcome: LocationOutcome | null) => void>();
  const { result } = renderHook(() => useChosenPlace(useLocationOutcome({ onLocation })));
  act(() => result.current.choose(location, PLACE, "keyboard"));
  return onLocation;
}

test("METRO-113 a searched place highlights its station but draws no user pin", () => {
  expect(choose(NEAR_MOTIJHEEL)).toHaveBeenCalledWith({
    stationId: Core.stationId("motijheel"),
    position: null,
    origin: NEAR_MOTIJHEEL,
  });
});

test("METRO-113 an invalid location reports no station and no pin", () => {
  expect(choose({ lat: 200, lng: 0 })).toHaveBeenCalledWith({
    stationId: null,
    position: null,
    origin: null,
  });
});
