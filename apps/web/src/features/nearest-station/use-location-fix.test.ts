import type { Coordinate } from "@metro/core";
import * as Core from "@metro/core";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { fakePosition, fakePositionError } from "./geolocation-fakes";
import { useLocationFix } from "./use-location-fix";
import type { LocationOutcome } from "./use-location-outcome";
import { useLocationOutcome } from "./use-location-outcome";

/** Synthetic points near the first and the last station of the baseline dataset. */
const NEAR_UTTARA_NORTH: Coordinate = { lat: 23.87, lng: 90.367 };
const NEAR_MOTIJHEEL: Coordinate = { lat: 23.728, lng: 90.419 };
/** A synthetic point in the open Atlantic, far outside the Dhaka area (planning#336). */
const OPEN_OCEAN: Coordinate = { lat: 0, lng: -30 };
/** A synthetic point about 5.6 km north of the Dhaka area's north edge (planning#337). */
const JUST_NORTH: Coordinate = { lat: Core.DHAKA_AREA.north + 0.05, lng: 90.4 };
/** Midpoint of the first two stations: the worst place for "nearest" (a bisector), from the real dataset. */
const BISECTOR: Coordinate = (() => {
  const [a, b] = Core.baselineDataset.stations;
  if (a === undefined || b === undefined) throw new Error("dataset too small");
  return {
    lat: (a.coordinate.lat + b.coordinate.lat) / 2,
    lng: (a.coordinate.lng + b.coordinate.lng) / 2,
  };
})();

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
  Reflect.deleteProperty(navigator, "geolocation");
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function geolocation(run: (success: PositionCallback, failure: PositionErrorCallback) => void) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: run },
  });
}

function fixAt(point: Coordinate, accuracy?: number): void {
  geolocation((success) => success(fakePosition(point.lat, point.lng, accuracy)));
}

/** The fix flow over the real outcome, as the slice wires them. */
function setup() {
  const onLocation = vi.fn<(outcome: LocationOutcome | null) => void>();
  const onSettle = vi.fn<() => void>();
  const view = renderHook(
    ({ pickSeq }) => {
      const outcome = useLocationOutcome({ onLocation, onSettle });
      return { outcome, fix: useLocationFix({ outcome, pickSeq }) };
    },
    { initialProps: { pickSeq: 0 } },
  );
  return {
    view,
    onLocation,
    onSettle,
    state: () => view.result.current.outcome,
    press: async (): Promise<void> => {
      await act(async () => {
        await view.result.current.fix.findMe();
      });
    },
  };
}

test("METRO-113 pressing the button again while locating asks again, and only the later answer counts", async () => {
  const successes: PositionCallback[] = [];
  geolocation((success) => {
    successes.push(success);
  });
  const { view, onLocation, state } = setup();
  act(() => {
    void view.result.current.fix.findMe();
    void view.result.current.fix.findMe();
  });
  expect(successes).toHaveLength(2);
  await act(async () => {
    successes[0]?.(fakePosition(NEAR_MOTIJHEEL.lat, NEAR_MOTIJHEEL.lng));
    await Promise.resolve();
  });
  expect(onLocation).not.toHaveBeenCalled();
  await act(async () => {
    successes[1]?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(onLocation).toHaveBeenCalledTimes(1);
  expect(state().shown?.origin).toEqual(NEAR_UTTARA_NORTH);
});

test("METRO-113 a station pick clears a stale notice", async () => {
  geolocation((_success, failure) => failure(fakePositionError(1)));
  const { view, press, state } = setup();
  await press();
  expect(state().notice?.kind).toBe("denied");
  view.rerender({ pickSeq: 1 });
  expect(state().notice).toBeNull();
});

test("METRO-113 unmounting during a locating means no callback and no sheet move when the answer arrives", async () => {
  const successes: PositionCallback[] = [];
  geolocation((success) => {
    successes.push(success);
  });
  const { view, onLocation, onSettle } = setup();
  act(() => {
    void view.result.current.fix.findMe();
  });
  view.unmount();
  await act(async () => {
    successes[0]?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(onLocation).not.toHaveBeenCalled();
  expect(onSettle).toHaveBeenCalledTimes(1);
});

// The handoff's "up to 2,000 m is a result" is superseded by METRO-103: with real core, accuracy above 100 m
// is rough when the runner-up could be nearer (the 2r rule), so a 1,500 m fix at a bisector is rough.
test("METRO-103 at a bisector, core's rule gives a 100 m fix a station", async () => {
  fixAt(BISECTOR, 100);
  const { press, state } = setup();
  await press();
  expect(state().shown?.origin).toEqual(BISECTOR);
  expect(state().notice).toBeNull();
});

test("METRO-103 at a bisector, core's rule makes 1,500 m and 2,000 m fixes rough", async () => {
  for (const meters of [1500, 2000]) {
    fixAt(BISECTOR, meters);
    const { press, state } = setup();
    await press();
    expect(state().notice).toEqual({ kind: "rough", meters, focus: true });
    expect(state().shown).toBeNull();
    cleanup();
  }
});

test("METRO-103 a fix with unknown accuracy is treated as rough, with copy that states no size", async () => {
  for (const unknown of [Number.NaN, Infinity, -5]) {
    fixAt(NEAR_UTTARA_NORTH, unknown);
    const { press, state } = setup();
    await press();
    expect(state().notice).toEqual({ kind: "rough", meters: null, focus: true });
    expect(state().shown).toBeNull();
    cleanup();
  }
});

test("METRO-103 a precise fix gives the station and the pin, with no notice", async () => {
  fixAt(NEAR_UTTARA_NORTH, 20);
  const { press, state, onLocation } = setup();
  await press();
  expect(state().notice).toBeNull();
  expect(onLocation).toHaveBeenCalledWith({
    stationId: Core.stationId("uttara-north"),
    position: { lat: 23.87, lng: 90.367 },
    origin: { lat: 23.87, lng: 90.367 },
  });
});

test("METRO-103 a failed locate after a rough one drops the rough copy", async () => {
  fixAt(NEAR_UTTARA_NORTH, 25_000);
  const { press, state } = setup();
  await press();
  expect(state().notice?.kind).toBe("rough");
  geolocation((_success, failure) => failure(fakePositionError(1)));
  await press();
  expect(state().notice).toEqual({ kind: "denied", focus: true });
});

test("METRO-103 a GPS-grade fix of 100 m is never called rough, even at a bisector", async () => {
  fixAt(NEAR_UTTARA_NORTH, 100);
  const { press, state } = setup();
  await press();
  expect(state().shown?.origin).toEqual(NEAR_UTTARA_NORTH);
  expect(state().notice).toBeNull();
});

test("METRO-103 an invalid position is the empty state, never the rough copy", async () => {
  // LocationResult renders an invalid origin as the empty state (LocationResult.test.tsx).
  fixAt({ lat: 200, lng: 0 }, 25_000);
  const { press, state } = setup();
  await press();
  expect(state().shown?.origin).toEqual({ lat: 200, lng: 0 });
  expect(state().notice).toBeNull();
});

test("planning#336 a far fix is outside even when it is coarse: the out-of-area notice, not the rough one", async () => {
  fixAt(OPEN_OCEAN, 25_000);
  const { press, state } = setup();
  await press();
  expect(state().notice).toEqual({ kind: "outside", focus: true, place: false });
});

test("planning#337 a coarse fix just outside Dhaka whose circle reaches the area shows the rough notice", async () => {
  fixAt(JUST_NORTH, 25_000);
  const { press, state, onLocation } = setup();
  await press();
  expect(state().notice).toEqual({ kind: "rough", meters: 25_000, focus: true });
  // No result is shown, so no walking route is requested.
  expect(state().shown).toBeNull();
  expect(onLocation).toHaveBeenCalledExactlyOnceWith(null);
});

test("planning#337 a coarse fix whose circle stops short of the area, or a precise fix just outside, is outside", async () => {
  for (const accuracy of [3_000, 20]) {
    fixAt(JUST_NORTH, accuracy);
    const { press, state } = setup();
    await press();
    expect(state().notice).toEqual({ kind: "outside", focus: true, place: false });
    cleanup();
  }
});
