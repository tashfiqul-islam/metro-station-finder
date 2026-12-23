import { walkingDistanceMeters } from "@metro/core";
import type { Coordinate } from "@metro/core";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import type { MapsState, RouteService } from "../../adapters/maps/context";
import { copy } from "./copy";
import { formatMinutes } from "./format";

/** A synthetic point near the first station of the baseline dataset. */
const NEAR_UTTARA_NORTH: Coordinate = { lat: 23.87, lng: 90.367 };

/**
 * The pace module keeps this page's choice in memory: each test loads it, the result and the Maps context (which
 * must be the same module instance the result reads) fresh.
 */
async function load() {
  vi.resetModules();
  const [{ LocationResult }, pace, { MapsContext }] = await Promise.all([
    import("./LocationResult"),
    import("../../preferences/pace"),
    import("../../adapters/maps/context"),
  ]);
  return { LocationResult, MapsContext, ...pace };
}

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function maps(walk: RouteService["walk"]): MapsState {
  return { status: "ready", routes: { walk }, places: null, load: () => {} };
}

test("planning#193 AC4 a 10 minute walk shows 16 minutes at Slower, in place, with no new route request", async () => {
  const { LocationResult, MapsContext, setPace } = await load();
  const walk = vi.fn<RouteService["walk"]>(() =>
    Promise.resolve({ distance: walkingDistanceMeters(800), durationSeconds: 600, path: [] }),
  );
  render(
    <MapsContext value={maps(walk)}>
      <LocationResult origin={NEAR_UTTARA_NORTH} focus={false} />
    </MapsContext>,
  );
  const shown = await screen.findByText("about 800 m, 10 min · est.");
  await act(async () => {
    setPace("slower");
  });
  expect(shown.textContent).toBe(`about 800 m, 16 min · est. ${copy.walkWarning}`);
  await act(async () => {
    setPace("normal");
  });
  expect(shown.textContent).toBe(`about 800 m, 10 min · est. ${copy.walkWarning}`);
  expect(walk).toHaveBeenCalledOnce();
});

test("planning#193 AC4 a saved Slower applies to the first walking time shown", async () => {
  localStorage.setItem("msf:v1:pace", "slower");
  const { LocationResult, MapsContext } = await load();
  const walk = vi.fn<RouteService["walk"]>(() =>
    Promise.resolve({ distance: walkingDistanceMeters(800), durationSeconds: 600, path: [] }),
  );
  render(
    <MapsContext value={maps(walk)}>
      <LocationResult origin={NEAR_UTTARA_NORTH} focus={false} />
    </MapsContext>,
  );
  expect(await screen.findByText("about 800 m, 16 min · est.")).toBeTruthy();
});

test("planning#193 AC4 the shown minutes round once, after the pace: 449 s at Slower is 12 min, not 11", async () => {
  const { walkingSeconds } = await import("@metro/core");
  expect(formatMinutes(walkingSeconds(449, "slower"))).toBe("12 min");
  expect(formatMinutes(walkingSeconds(449, "normal"))).toBe("7 min");
  // At least one minute, as before.
  expect(formatMinutes(walkingSeconds(10, "slower"))).toBe("1 min");
});
