import { baselineDataset, walkingDistanceMeters } from "@metro/core";
import type { Coordinate } from "@metro/core";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import type { MapsState, RouteService, WalkingRoute } from "../../adapters/maps/context";
import type { TravelMode } from "../../adapters/maps/routes";
import { useWalkingRoute } from "./walking-route";
import type { RouteView } from "./walking-route";

const [station] = baselineDataset.stations;
if (station === undefined) throw new Error("The baseline dataset has no station");
const origin: Coordinate = { lat: 23.87, lng: 90.367 };
const answer: WalkingRoute = {
  distance: walkingDistanceMeters(1200),
  durationSeconds: 840,
  path: [origin, station.coordinate],
};

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);

function state(service: RouteService | null): MapsState {
  return { status: "ready", routes: service, places: null, load: vi.fn<() => void>() };
}

test("METRO-126 a new service object for the same result attaches to the one request and never asks twice", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(answer));
  const { result, rerender } = renderHook(
    ({ maps }: { maps: MapsState }) => useWalkingRoute(maps, origin, station.coordinate),
    { initialProps: { maps: state({ walk, drive: vi.fn<RouteService["drive"]>() }) } },
  );
  await waitFor(() => expect(result.current).toEqual({ phase: "success", route: answer }));
  // The provider publishes a different service object (same result key): the effect runs again.
  await act(async () => rerender({ maps: state({ walk, drive: vi.fn<RouteService["drive"]>() }) }));
  expect(walk).toHaveBeenCalledTimes(1);
  expect(result.current).toEqual({ phase: "success", route: answer });
});

test("planning#355 a car route asks drive once per key, and a mode change never re-asks the walk", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(answer));
  const drive = vi.fn<RouteService["drive"]>(() => Promise.resolve(answer));
  const maps = state({ walk, drive });
  const { result, rerender } = renderHook<RouteView, { mode: TravelMode }>(
    ({ mode }) => useWalkingRoute(maps, origin, station.coordinate, mode),
    { initialProps: { mode: "walk" } },
  );
  await waitFor(() => expect(result.current.phase).toBe("success"));
  await act(async () => rerender({ mode: "drive" }));
  await waitFor(() => expect(result.current.phase).toBe("success"));
  expect(drive).toHaveBeenCalledExactlyOnceWith(origin, station.coordinate);
  expect(walk).toHaveBeenCalledTimes(1);
});
