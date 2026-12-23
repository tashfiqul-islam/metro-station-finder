import type { Coordinate } from "@metro/core";
import * as Core from "@metro/core";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { assertNoUnexpectedConsoleError } from "../../../test-support/console-guard";
import { MapsContext } from "../../adapters/maps/context";
import type { MapsState, RouteService, WalkingRoute } from "../../adapters/maps/context";
import { copy } from "./copy";
import { LocationResult } from "./LocationResult";
import { ROUTE_WATCHDOG_MS } from "./walking-route";

const override = vi.hoisted(() => ({ fare: null as unknown }));

vi.mock("@metro/core", async (importOriginal) => {
  const actual = await importOriginal<typeof Core>();
  return {
    ...actual,
    findFare: (...args: Parameters<typeof actual.findFare>) =>
      override.fare ?? actual.findFare(...args),
  };
});

/** Synthetic points near the first and the last station of the baseline dataset. */
const NEAR_UTTARA_NORTH: Coordinate = { lat: 23.87, lng: 90.367 };
const NEAR_MOTIJHEEL: Coordinate = { lat: 23.728, lng: 90.419 };
/** A walking route's path, as the adapter gives it: synthetic points, never a real street. */
const PATH: readonly Coordinate[] = [NEAR_UTTARA_NORTH, NEAR_MOTIJHEEL];

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  override.fare = null;
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function maps(walk: RouteService["walk"] | null): MapsState {
  return { status: "ready", routes: walk === null ? null : { walk }, places: null, load: () => {} };
}

function route(meters: number, durationSeconds: number): WalkingRoute {
  return { distance: Core.walkingDistanceMeters(meters), durationSeconds, path: PATH };
}

/** A result for a chosen place, as the slice mounts it: the heading takes focus. */
function result(state: MapsState, origin: Coordinate): ReactElement {
  return (
    <MapsContext value={state}>
      <LocationResult origin={origin} focus />
    </MapsContext>
  );
}

const heading = (name: string): HTMLElement => screen.getByRole("heading", { level: 2, name });

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing");
  return value;
}

const ROUTE_TEXT = "about 1.2 km, 15 min · est.";

test("METRO-114 a stored failure followed by a new service object does not ask again for the same result", async () => {
  vi.useFakeTimers();
  try {
    const first = vi.fn<RouteService["walk"]>(() => new Promise<WalkingRoute>(() => {}));
    const second = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
    const view = render(result(maps(first), NEAR_UTTARA_NORTH));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROUTE_WATCHDOG_MS + 1);
    });
    expect(screen.getByText(copy.routeUnavailable)).toBeTruthy();
    // The provider publishes a different service object (the libraries were reloaded, say).
    view.rerender(result(maps(second), NEAR_UTTARA_NORTH));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).not.toHaveBeenCalled();
    // The stored failure stands; nothing was asked a second time.
    expect(screen.getByText(copy.routeUnavailable)).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("METRO-114 a route that never answers ends as the fixed failure after the watchdog, and a late answer is ignored", async () => {
  vi.useFakeTimers();
  try {
    let answer: ((value: WalkingRoute) => void) | null = null;
    render(
      result(
        maps(
          () =>
            new Promise<WalkingRoute>((resolve) => {
              answer = resolve;
            }),
        ),
        NEAR_UTTARA_NORTH,
      ),
    );
    expect(screen.getByText(copy.routeLoading)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ROUTE_WATCHDOG_MS + 1);
    });
    expect(screen.getByText(copy.routeUnavailable)).toBeTruthy();
    await act(async () => {
      answer?.(route(1234, 900));
      await Promise.resolve();
    });
    expect(screen.queryByText(ROUTE_TEXT)).toBeNull();
    expect(heading("Uttara North")).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});

test("METRO-88 a failed route request shows fixed copy and keeps the station and fare", async () => {
  render(
    result(
      maps(() => Promise.reject(new Error("https://x.test?lat=23.8"))),
      NEAR_UTTARA_NORTH,
    ),
  );
  expect(await screen.findByText(copy.routeUnavailable)).toBeTruthy();
  expect(document.body.textContent).not.toContain("x.test");
  expect(heading("Uttara North")).toBeTruthy();
  expect(document.querySelector(".result__fare")).not.toBeNull();
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});

test("planning#354 a shown walking route carries Google's beta warning inside the same status as the estimate", async () => {
  render(
    result(
      maps(() => Promise.resolve(route(1234, 900))),
      NEAR_UTTARA_NORTH,
    ),
  );
  const status = screen.getByRole("status");
  // While the route loads there is no route, so no warning.
  expect(screen.queryByText(copy.walkWarning)).toBeNull();
  await screen.findByText(ROUTE_TEXT);
  expect(status.textContent).toBe(`${ROUTE_TEXT} ${copy.walkWarning}`);
  expect(within(status).getByText(copy.walkWarning).className).toBe("result__walk-note");
});

test("planning#354 a failed route shows no walking-route warning: no route is shown", async () => {
  render(
    result(
      maps(() => Promise.reject(new Error("failed"))),
      NEAR_UTTARA_NORTH,
    ),
  );
  await screen.findByText(copy.routeUnavailable);
  expect(screen.queryByText(copy.walkWarning)).toBeNull();
});

test("METRO-113 the result shows the fare range from core, the footnote from the provenance and the Directions link", () => {
  render(result(maps(null), NEAR_MOTIJHEEL));
  const fare = must(document.querySelector<HTMLElement>(".result__fare"));
  expect(fare.textContent).toContain("Single fare from here");
  // Motijheel is the end of the line: the cheapest is the next stop, the dearest the far end.
  expect(fare.textContent).toContain("20 taka");
  expect(fare.textContent).toContain("100 taka");
  // planning#361: the same range with a card, 10% off, as a second line.
  expect(document.querySelector(".fare-card")?.textContent).toBe(
    "With MRT or Rapid Pass ৳18–৳9018 taka to 90 taka",
  );
  expect(
    screen.getByText(
      "Fares as of: DTCA notice dated 8 September 2022; last checked 5 November 2026.",
    ),
  ).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/sample data/iu);
  const link = screen.getByRole("link", { name: /Directions in Google Maps/u });
  const url = new URL(link.getAttribute("href") ?? "");
  expect(Array.from(url.searchParams)).toHaveLength(3);
  expect(url.searchParams.get("api")).toBe("1");
  expect(url.searchParams.get("travelmode")).toBe("walking");
  expect(url.searchParams.get("destination")).toBe(
    `${Core.baselineDataset.stations[15]?.coordinate.lat.toFixed(6)},${Core.baselineDataset.stations[15]?.coordinate.lng.toFixed(6)}`,
  );
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});

test("METRO-113 a station without any known fare shows no fare and no footnote, never zero", () => {
  override.fare = { kind: "unknown-fare", reason: "no-fare-entry" };
  render(result(maps(null), NEAR_MOTIJHEEL));
  expect(heading("Motijheel")).toBeTruthy();
  expect(document.querySelector(".result__fare")).toBeNull();
  expect(document.querySelector(".fare-card")).toBeNull();
  expect(screen.queryByText(/Fares as of/u)).toBeNull();
  expect(document.body.textContent).not.toContain("0 taka");
});

test("METRO-113 Also nearby lists the two next-nearest stations with labelled estimates", () => {
  render(result(maps(null), NEAR_MOTIJHEEL));
  const section = must(document.querySelector<HTMLElement>(".also"));
  expect(within(section).getByRole("heading", { level: 3, name: copy.alsoNearby })).toBeTruthy();
  const cards = within(section).getAllByRole("listitem");
  expect(cards.map((card) => card.querySelector(".also__name")?.textContent)).toEqual([
    "Bangladesh Secretariat",
    "Dhaka University",
  ]);
  for (const card of cards) {
    expect(card.querySelector(".also__meta")?.textContent).toMatch(
      /^about [\d.]+ (m|km) · est\.$/u,
    );
  }
  // Cards report only: no link, no button.
  expect(within(section).queryAllByRole("link")).toEqual([]);
  expect(within(section).queryAllByRole("button")).toEqual([]);
});

test("METRO-88 an invalid location is the empty state", () => {
  render(result(maps(null), { lat: 200, lng: 0 }));
  const empty = heading(copy.resultHeading);
  expect(document.activeElement).toBe(empty);
  expect(screen.getByText(copy.empty)).toBeTruthy();
  expect(document.querySelector(".result__fare")).toBeNull();
  expect(screen.queryByRole("link", { name: /Directions/u })).toBeNull();
});

test("METRO-88 never renders or logs a provider error or a coordinate from a failure", async () => {
  const spies = (["error", "warn", "log", "info", "debug"] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation(() => {}),
  );
  render(
    <StrictMode>
      {result(
        maps(() => Promise.reject(new Error("key=abc lat=23.8 lng=90.4"))),
        NEAR_UTTARA_NORTH,
      )}
    </StrictMode>,
  );
  await screen.findByText(copy.routeUnavailable);
  for (const fragment of ["key=abc", "lat=", "lng="]) {
    expect(document.body.textContent).not.toContain(fragment);
  }
  for (const spy of spies) {
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  }
});
