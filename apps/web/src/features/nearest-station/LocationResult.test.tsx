import type { Coordinate } from "@metro/core";
import * as Core from "@metro/core";
import { act, cleanup, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import type { ReactElement } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { assertNoUnexpectedConsoleError } from "../../../test-support/console-guard";
import { MapsContext } from "../../adapters/maps/context";
import type {
  MapsState,
  PlaceSuggestion,
  RouteService,
  WalkingRoute,
} from "../../adapters/maps/context";
import { copy } from "./copy";
import { LocationResult } from "./LocationResult";
import type { ShownRoute } from "./LocationResult";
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

function maps(
  walk: RouteService["walk"] | null,
  drive: RouteService["drive"] = () => Promise.reject(new Error("no car route in this test")),
): MapsState {
  return {
    status: "ready",
    routes: walk === null ? null : { walk, drive },
    places: null,
    load: () => {},
  };
}

function route(meters: number, durationSeconds: number): WalkingRoute {
  return { distance: Core.walkingDistanceMeters(meters), durationSeconds, path: PATH };
}

/** A place chosen in the search, with a Bangla name and a reserved character. */
const PLACE: PlaceSuggestion = {
  id: "sample-place-id",
  name: "নমুনা & Place",
  detail: "Sample Road",
  range: null,
};

/** A result as the slice mounts it (the heading takes focus): for the device position, or for a chosen place. */
function result(
  state: MapsState,
  origin: Coordinate,
  place: PlaceSuggestion | null = null,
): ReactElement {
  return (
    <MapsContext value={state}>
      <LocationResult origin={origin} place={place} focus />
    </MapsContext>
  );
}

const heading = (name: string): HTMLElement => screen.getByRole("heading", { level: 2, name });

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing");
  return value;
}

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
    expect(document.querySelector(".dir-summary__time")).toBeNull();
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

test("planning#354 a shown walking route carries Google's beta warning in a status of its own, right after the answer", async () => {
  render(
    result(
      maps(() => Promise.resolve(route(1234, 900))),
      NEAR_UTTARA_NORTH,
    ),
  );
  const status = must(document.querySelector<HTMLElement>(".dir-summary output"));
  // While the route loads there is no route, so no warning.
  expect(screen.queryByText(copy.walkWarning)).toBeNull();
  await screen.findByText("15 min", { selector: ".dir-summary__time" });
  expect(status.textContent).toBe("15 min walk, about 1.2 km");
  const note = screen.getByText(copy.walkWarning);
  expect(note.tagName).toBe("OUTPUT");
  expect(must(document.querySelector(".dir-sheet")).contains(note)).toBe(true);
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
  // planning#372: with no route distance, the note says how far the station is.
  expect(must(document.querySelector(".dir-note")).textContent).toMatch(
    /^The station is about [\d.]+ (m|km) away in a straight line\.$/u,
  );
});

test("planning#355 a car route shows no walking-route warning", async () => {
  render(
    result(
      maps(
        () => Promise.resolve(route(1234, 900)),
        () => Promise.resolve(route(2600, 360)),
      ),
      NEAR_UTTARA_NORTH,
    ),
  );
  await screen.findByText(copy.walkWarning);
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  await screen.findByText("6 min", { selector: ".dir-summary__time" });
  expect(screen.queryByText(copy.walkWarning)).toBeNull();
  expect(screen.getByText(copy.driveNote)).toBeTruthy();
});

test("METRO-113 the result shows the fare range from core, the footnote from the provenance and the Directions link", () => {
  render(result(maps(null), NEAR_MOTIJHEEL));
  const fare = must(document.querySelector<HTMLElement>(".result__fare"));
  expect(fare.textContent).toContain("Single fare from this station");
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
  const link = screen.getByRole("link", { name: /Open in Google Maps/u });
  // planning#371: the station by its Google name and place ID, the device position left out for Google to fill.
  expect(Array.from(new URL(link.getAttribute("href") ?? "").searchParams)).toEqual([
    ["api", "1"],
    ["destination", "Motijheel Metro Rail Station"],
    ["destination_place_id", "ChIJGUn2O8C5VTcRQr7nsm1YvAc"],
    ["travelmode", "walking"],
  ]);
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

test("planning#355 other stations nearby are destinations: one tap routes there and its name takes focus", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  render(result(maps(walk), NEAR_MOTIJHEEL));
  const section = must(document.querySelector<HTMLElement>(".also"));
  expect(within(section).getByRole("heading", { level: 3, name: copy.alsoNearby })).toBeTruthy();
  const buttons = within(section).getAllByRole("button");
  expect(buttons.map((button) => button.querySelector(".also__name")?.textContent)).toEqual([
    `${copy.routeTo} Bangladesh Secretariat`,
    `${copy.routeTo} Dhaka University`,
  ]);
  for (const button of buttons) {
    expect(button.querySelector(".also__meta")?.textContent).toMatch(/^about [\d.]+ (m|km)$/u);
  }
  await act(async () => {
    must(buttons[0]).click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(document.activeElement).toBe(heading("Bangladesh Secretariat"));
  // Only the nearest station says so.
  const line = must(document.querySelector(".dir-station .metric__about"));
  expect(line.textContent).toContain("Stop 15 of 16");
  expect(line.textContent).not.toContain(copy.nearest);
  const secretariat = must(
    Core.baselineDataset.stations.find((s) => s.name === "Bangladesh Secretariat"),
  );
  expect(walk).toHaveBeenLastCalledWith(NEAR_MOTIJHEEL, secretariat.coordinate);
  // The nearest station is now an alternative, so the rider can go back to it.
  expect(within(section).getByRole("button", { name: /Route to Motijheel/u })).toBeTruthy();
});

test("planning#355 Car asks for one car route only when chosen; its time shows on the chip and the link drives", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  const drive = vi.fn<RouteService["drive"]>(() => Promise.resolve(route(2600, 360)));
  render(result(maps(walk, drive), NEAR_MOTIJHEEL));
  expect(await screen.findByText("15 min", { selector: ".dir-summary__time" })).toBeTruthy();
  expect(drive).not.toHaveBeenCalled();
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  expect(await screen.findByText("6 min", { selector: ".dir-summary__time" })).toBeTruthy();
  expect(drive).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: /Car/u }).textContent).toContain("6 min");
  const link = screen.getByRole("link", { name: /Open in Google Maps/u });
  expect(new URL(link.getAttribute("href") ?? "").searchParams.get("travelmode")).toBe("driving");
  await act(async () => screen.getByRole("button", { name: /Walk/u }).click());
  expect(walk).toHaveBeenCalledTimes(1);
  expect(drive).toHaveBeenCalledTimes(1);
});

/** The "Open in Google Maps" link's query, in order. */
const linkQuery = (): string[][] =>
  Array.from(
    new URL(screen.getByRole("link", { name: /Open in Google Maps/u }).getAttribute("href") ?? "")
      .searchParams,
  );
const STATION_ORIGIN = [
  ["origin", "Motijheel Metro Rail Station"],
  ["origin_place_id", "ChIJGUn2O8C5VTcRQr7nsm1YvAc"],
];
/** The chosen place as one end of the link. */
const placeEnd = (end: string) => [
  [end, "নমুনা & Place, Sample Road"],
  [`${end}_place_id`, "sample-place-id"],
];

test("planning#371 a chosen place is where the rider is going: route, fields and link run station to place", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  const drive = vi.fn<RouteService["drive"]>(() => Promise.resolve(route(2600, 360)));
  render(result(maps(walk, drive), NEAR_MOTIJHEEL, PLACE));
  await screen.findByText("15 min", { selector: ".dir-summary__time" });
  const motijheel = must(Core.baselineDataset.stations[15]);
  expect(walk.mock.calls).toEqual([[motijheel.coordinate, NEAR_MOTIJHEEL]]);
  const station = screen.getByRole("combobox", { name: copy.from });
  const place = screen.getByRole("button", { name: `To: ${PLACE.name}, change the end` });
  expect(station.compareDocumentPosition(place)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  expect(linkQuery()).toEqual([
    ["api", "1"],
    ...STATION_ORIGIN,
    ...placeEnd("destination"),
    ["travelmode", "walking"],
  ]);
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  expect(drive.mock.calls).toEqual([[motijheel.coordinate, NEAR_MOTIJHEEL]]);
  expect(linkQuery().at(-1)).toEqual(["travelmode", "driving"]);
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  expect(drive).toHaveBeenLastCalledWith(NEAR_MOTIJHEEL, motijheel.coordinate);
  expect(linkQuery()).toEqual([
    ["api", "1"],
    ...placeEnd("origin"),
    ["destination", "Motijheel Metro Rail Station"],
    ["destination_place_id", "ChIJGUn2O8C5VTcRQr7nsm1YvAc"],
    ["travelmode", "driving"],
  ]);
});

test("planning#371 another station keeps the direction, as it starts and after Swap", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  render(result(maps(walk), NEAR_MOTIJHEEL, PLACE));
  await act(async () =>
    screen.getByRole("button", { name: /^Route to Bangladesh Secretariat/u }).click(),
  );
  expect(linkQuery()[1]).toEqual(["origin", "Bangladesh Secretariat Metro Station"]);
  const secretariat = must(Core.baselineDataset.stations[14]);
  expect(walk).toHaveBeenLastCalledWith(secretariat.coordinate, NEAR_MOTIJHEEL);
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  await act(async () => screen.getByRole("button", { name: /^Route to Motijheel/u }).click());
  expect(linkQuery()[3]).toEqual(["destination", "Motijheel Metro Rail Station"]);
});

test("planning#371 a place with no detail line is named alone in the link", () => {
  render(result(maps(null), NEAR_MOTIJHEEL, { ...PLACE, detail: "" }));
  expect(linkQuery()).toContainEqual(["destination", PLACE.name]);
});

test("planning#371 the device position never reaches the link, in either direction or mode", async () => {
  render(result(maps(null), NEAR_MOTIJHEEL));
  const seen: string[] = [];
  const read = (): void => {
    const href = screen.getByRole("link", { name: /Open in Google Maps/u }).getAttribute("href");
    seen.push(must(href));
  };
  read();
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  read();
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  read();
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  read();
  expect(new Set(seen).size).toBe(4);
  for (const href of seen) {
    expect(href).not.toContain(String(NEAR_MOTIJHEEL.lat));
    expect(href).not.toContain(String(NEAR_MOTIJHEEL.lng));
    // No decimal number at all, and only the station's end.
    expect(href).not.toMatch(/\d\.\d/u);
    expect(new URL(href).searchParams.size).toBe(4);
  }
});

test("planning#355 swap routes from the station to the start; the link starts at the station", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  render(result(maps(walk), NEAR_MOTIJHEEL));
  const motijheel = must(Core.baselineDataset.stations[15]);
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  expect(walk).toHaveBeenLastCalledWith(motijheel.coordinate, NEAR_MOTIJHEEL);
  expect(linkQuery()).toEqual([["api", "1"], ...STATION_ORIGIN, ["travelmode", "walking"]]);
});

test("planning#355 the station field changes the destination to any station; a car failure keeps the result", async () => {
  const drive = vi.fn<RouteService["drive"]>(() =>
    Promise.reject(new Error("https://x.test?lat=23.8")),
  );
  render(
    result(
      maps(() => Promise.resolve(route(1234, 900)), drive),
      NEAR_MOTIJHEEL,
    ),
  );
  const select = screen.getByRole<HTMLSelectElement>("combobox", { name: copy.to });
  expect(select.value).toBe(Core.baselineDataset.stations[15]?.id);
  const first = must(Core.baselineDataset.stations[0]);
  await act(async () => {
    select.value = first.id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  expect(heading(first.name)).toBeTruthy();
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  expect(await screen.findByText(copy.driveUnavailable)).toBeTruthy();
  expect(document.body.textContent).not.toContain("x.test");
  expect(document.querySelector(".result__fare")).not.toBeNull();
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

test("planning#355 after Car and back to Walk, a swap or another station asks for no car route", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  const drive = vi.fn<RouteService["drive"]>(() => Promise.resolve(route(2600, 360)));
  render(result(maps(walk, drive), NEAR_MOTIJHEEL));
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  await screen.findByText("6 min", { selector: ".dir-summary__time" });
  await act(async () => screen.getByRole("button", { name: /Walk/u }).click());
  // The car time of this trip stays on its button.
  expect(screen.getByRole("button", { name: /Car/u }).textContent).toContain("6 min");
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  await act(async () =>
    screen.getByRole("button", { name: /^Route to Bangladesh Secretariat/u }).click(),
  );
  await act(async () => {});
  expect(drive).toHaveBeenCalledTimes(1);
  // Car again asks for the new trip's car route.
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  expect(drive).toHaveBeenCalledTimes(2);
});

test("planning#355 after Swap the start field names the place as the end; the station field is the start", async () => {
  render(
    result(
      maps(() => Promise.resolve(route(1234, 900))),
      NEAR_MOTIJHEEL,
    ),
  );
  expect(
    screen.getByRole("button", { name: "From: Your location, change the start" }),
  ).toBeTruthy();
  expect(screen.getByRole("combobox", { name: copy.to })).toBeTruthy();
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  expect(screen.getByRole("button", { name: "To: Your location, change the end" })).toBeTruthy();
  expect(screen.getByRole("combobox", { name: copy.from })).toBeTruthy();
});

test("planning#355, planning#359 the station's Bangla name shows under its name, marked as Bangla", () => {
  render(result(maps(null), NEAR_MOTIJHEEL));
  const motijheel = must(Core.baselineDataset.stations[15]);
  const bn = must(document.querySelector<HTMLElement>(".result .station-bn"));
  expect(bn.textContent).toBe(motijheel.bn);
  expect(bn.getAttribute("lang")).toBe("bn");
});

test("planning#355 on Walk no car route is asked, even after a failed one: Car, Walk, Swap, Swap back", async () => {
  const drive = vi.fn<RouteService["drive"]>(() => Promise.reject(new Error("no car route")));
  render(
    result(
      maps(() => Promise.resolve(route(1234, 900)), drive),
      NEAR_MOTIJHEEL,
    ),
  );
  await act(async () => screen.getByRole("button", { name: /Car/u }).click());
  expect(await screen.findByText(copy.driveUnavailable)).toBeTruthy();
  await act(async () => screen.getByRole("button", { name: /Walk/u }).click());
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  await act(async () => {});
  expect(drive).toHaveBeenCalledTimes(1);
});

const marks = (): readonly string[] =>
  Array.from(document.querySelectorAll(".dir-field__mark"), (mark) =>
    mark.className.replace(/.*dir-field__mark--/u, ""),
  );

test("planning#372 the card's marks and the map's direction follow the route: start first, end second", async () => {
  const onRoute = vi.fn<(route: ShownRoute | null) => void>();
  const show = (place: PlaceSuggestion | null): ReactElement => (
    <MapsContext value={maps(() => Promise.resolve(route(1234, 900)))}>
      <LocationResult origin={NEAR_MOTIJHEEL} place={place} focus onRoute={onRoute} />
    </MapsContext>
  );
  const { unmount } = render(show(PLACE));
  await act(async () => {});
  expect(marks()).toEqual(["start", "end"]);
  expect(onRoute).toHaveBeenLastCalledWith(
    expect.objectContaining({ reversed: true, time: "15 min" }),
  );
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  expect(marks()).toEqual(["start", "end"]);
  expect(onRoute).toHaveBeenLastCalledWith(expect.objectContaining({ reversed: false }));
  unmount();
  // The device position keeps its own dot, whichever end it is.
  render(show(null));
  await act(async () => {});
  expect(marks()).toEqual(["me", "end"]);
  await act(async () => screen.getByRole("button", { name: copy.swap }).click());
  expect(marks()).toEqual(["start", "me"]);
});
