import type { Coordinate, Station } from "@metro/core";
import * as Core from "@metro/core";
import {
  act,
  cleanup,
  fireEvent,
  render as renderPlain,
  screen,
  within,
} from "@testing-library/react";
import { StrictMode, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { MapsContext } from "../../adapters/maps/context";
import type {
  MapsStatus,
  PlaceSuggestion,
  RouteService,
  WalkingRoute,
} from "../../adapters/maps/context";
import { createRouteService } from "../../adapters/maps/routes";
import type { RouteApi } from "../../adapters/maps/routes";
import { copy } from "./copy";
import { WATCHDOG_MS } from "./geolocate";
import { fakePosition, fakePositionError } from "./geolocation-fakes";
import { NearestStation } from "./NearestStation";
import type { LocationOutcome } from "./NearestStation";

/** Synthetic points near the first and the last station of the baseline dataset. */
const NEAR_UTTARA_NORTH: Coordinate = { lat: 23.87, lng: 90.367 };
const NEAR_MOTIJHEEL: Coordinate = { lat: 23.728, lng: 90.419 };
/** A walking route's path, as the adapter gives it: synthetic points, never a real street. */
const PATH: readonly Coordinate[] = [NEAR_UTTARA_NORTH, NEAR_MOTIJHEEL];
/** A synthetic point in the open Atlantic, far outside the Dhaka area (planning#336). */
const OPEN_OCEAN: Coordinate = { lat: 0, lng: -30 };

/** What the screen hands the search field (METRO-163): the field itself is tested in `PlaceSearch.test.tsx`. */
interface FakeSearchProps {
  readonly stations: readonly Station[];
  readonly onStation: (station: Station, source: "keyboard" | "pointer") => void;
  readonly onPlace: (location: Coordinate, place: PlaceSuggestion) => void;
  readonly onPlaceFailure: () => void;
  readonly onLocate?: () => void;
  readonly onEngage: () => void;
  readonly focusOnMount?: boolean;
}

const captured = vi.hoisted(() => ({
  props: null as FakeSearchProps | null,
  /** When set, the field hands focus to the page's first button as Maps becomes unavailable. */
  handFocusWhenUnavailable: false,
}));

vi.mock("../place-search/PlaceSearch", async () => {
  const react = await import("react");
  const maps = await import("../../adapters/maps/context");
  return {
    SEARCH_INPUT_ID: "place-search-input",
    PlaceSearch: (props: FakeSearchProps) => {
      captured.props = props;
      const { status } = maps.useMaps();
      react.useEffect(() => {
        if (captured.handFocusWhenUnavailable && status === "unavailable") {
          document.querySelector("button")?.focus();
        }
      }, [status]);
      return react.createElement("input", {
        id: "place-search-input",
        "aria-label": "fake search box",
        onInput: () => props.onEngage(),
      });
    },
  };
});

const fieldProps = (): FakeSearchProps => {
  if (captured.props === null) throw new Error("the field was not rendered");
  return captured.props;
};

const world = {
  status: "ready" as MapsStatus,
  load: vi.fn<() => void>(),
  service: null as RouteService | null,
};

const listeners = new Set<() => void>();
const stateOf = () => ({
  status: world.status,
  routes: world.service,
  places: null,
  load: world.load,
});
let published = stateOf();

/** The published Maps state: a new object only when the world changed, as a store snapshot must be. */
function snapshot(): typeof published {
  if (
    published.status !== world.status ||
    published.routes !== world.service ||
    published.load !== world.load
  )
    published = stateOf();
  return published;
}

/** Changes the published Maps state while the screen is mounted (the libraries arriving late, say). */
function publish(next: { status?: MapsStatus; service?: RouteService | null }): void {
  if (next.status !== undefined) world.status = next.status;
  if (next.service !== undefined) world.service = next.service;
  act(() => {
    for (const listener of listeners) listener();
  });
}

/** Publishes the test's chosen Maps state the way the real provider does. */
function FakeProvider({ children }: { readonly children: ReactNode }) {
  const value = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, snapshot);
  return <MapsContext value={value}>{children}</MapsContext>;
}

/** The slice under the test's provider, as the app's one provider sits above every screen (planning#177). */
const render = (ui: ReactElement) => renderPlain(ui, { wrapper: FakeProvider });

function routeService(
  walk: RouteService["walk"],
  drive: RouteService["drive"] = () => Promise.reject(new Error("no car route in this test")),
): RouteService {
  return { walk, drive };
}

function route(meters: number, durationSeconds: number): WalkingRoute {
  return { distance: Core.walkingDistanceMeters(meters), durationSeconds, path: PATH };
}

function geolocation(run: (success: PositionCallback, failure: PositionErrorCallback) => void) {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition: run },
  });
}

const somePlace = (name: string): PlaceSuggestion => ({
  id: "sample-place-id",
  name,
  detail: "Sample Road",
  range: null,
});

function pickPlace(location: Coordinate, name = "Sample Place"): void {
  act(() => fieldProps().onPlace(location, somePlace(name)));
}

const denied = fakePositionError(1);
const timeout = fakePositionError(3);

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
  // A station picked in one test would be a recent station of the next (planning#308).
  localStorage.clear();
  world.status = "ready";
  world.load = vi.fn<() => void>();
  world.service = null;
  captured.props = null;
  captured.handFocusWhenUnavailable = false;
  Reflect.deleteProperty(navigator, "geolocation");
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const heading = (name: string): HTMLElement => screen.getByRole("heading", { level: 2, name });

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing");
  return value;
}

/** The locating status: the one `output` (the search field, with its own status region, is a fake here). */
const locatingStatus = (): HTMLElement => must(document.querySelector("output"));

const good = (): void => geolocation((success) => success(fakePosition(23.87, 90.367, 20)));
/** planning#355: over the directions view, Use my location is reached through the start field, as in Google Maps. */
const pressLocate = (): void => {
  const start = screen.queryByRole("button", {
    name: new RegExp(`${copy.changeStart}|${copy.changeEnd}`, "u"),
  });
  if (start !== null) fireEvent.click(start);
  fireEvent.click(screen.getByRole("button", { name: copy.locateButton }));
};
/** The route summary as one text (its time, mode and distance are separate spans). */
const summary =
  (text: string) =>
  (_content: string, element: Element | null): boolean =>
    element?.tagName === "OUTPUT" && element.textContent === text;
const ROUTE_TEXT = summary("15 min walk, about 1.2 km");

test("METRO-88 idle: search, the location button and the consent line, and no result", () => {
  render(<NearestStation />);
  expect(screen.getByRole("heading", { level: 1, name: copy.heading })).toBeTruthy();
  // METRO-163: one field for stations and places, handed the 16 stations; the old label and hint are gone.
  expect(screen.getByRole("textbox", { name: "fake search box" })).toBeTruthy();
  expect(fieldProps().stations).toHaveLength(16);
  expect(screen.queryByText("Suggestions favor places in Dhaka.")).toBeNull();
  const button = screen.getByRole("button", { name: copy.locateButton });
  // planning#355: one sentence beside the button, today's full text behind Details.
  expect(document.getElementById("consent")?.textContent).toBe(copy.privacy);
  const details = screen.getByText(copy.privacyDetails).closest("details");
  expect(details?.textContent).toContain("not sent to our server");
  expect(details?.textContent).toContain("goes to Google");
  // planning#367: the route runs between the position and the station, either way after Swap, by walk or by car.
  expect(details?.textContent).toContain("only to work out the route between it and the station");
  // planning#356: the full text links the Terms and privacy page; the button is described by the text only.
  expect(details?.querySelector("a")).toBeNull();
  act(() => {
    if (details === null || details === undefined) throw new Error("no details");
    details.open = true;
    details.dispatchEvent(new Event("toggle"));
  });
  const terms = details?.querySelector<HTMLAnchorElement>("a");
  expect(terms?.textContent).toBe("Terms and privacy");
  expect(terms?.getAttribute("href")).toBe("/terms");
  expect(button.getAttribute("aria-describedby")).toBe("consent consent-full");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.queryByRole("heading", { name: copy.resultHeading })).toBeNull();
});

test("METRO-88 the route shows loading while the routes library is not ready, and asks for it once", () => {
  world.status = "idle";
  render(<NearestStation />);
  expect(world.load).not.toHaveBeenCalled();
  pickPlace(NEAR_UTTARA_NORTH);
  expect(screen.getByText(copy.routeLoading)).toBeTruthy();
  expect(heading("Uttara North")).toBeTruthy();
  expect(world.load).toHaveBeenCalledExactlyOnceWith();
});

test("METRO-114 a good device fix asks for exactly one walking route and shows it as an estimate", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  world.service = routeService(walk);
  good();
  render(<NearestStation />);
  pressLocate();
  expect(await screen.findByText(ROUTE_TEXT)).toBeTruthy();
  expect(walk).toHaveBeenCalledTimes(1);
  const [from, to] = walk.mock.calls[0] ?? [];
  expect(from).toEqual({ lat: 23.87, lng: 90.367 });
  expect(to).toEqual(Core.baselineDataset.stations[0]?.coordinate);
  // planning#355: the Walk mode is chosen, its time on its chip.
  expect(screen.getByRole("button", { name: /Walk/u }).getAttribute("aria-pressed")).toBe("true");
});

/** The real route service over a counted fake of Google's `Route.computeRoutes`, wrapped to count `walk` too. */
function countedRealService() {
  const computeRoutes = vi.fn<RouteApi["computeRoutes"]>(() =>
    Promise.resolve({
      routes: [{ distanceMeters: 1234, durationMillis: 900_000, path: [...PATH] }],
    }),
  );
  const real = createRouteService({ computeRoutes });
  const walk = vi.fn<RouteService["walk"]>((origin, destination) => real.walk(origin, destination));
  return { computeRoutes, walk, service: routeService(walk) };
}

test("METRO-114 under StrictMode (as in production) a good fix asks for one route and a place for one more", async () => {
  const { computeRoutes, walk, service } = countedRealService();
  world.service = service;
  good();
  const view = render(
    <StrictMode>
      <NearestStation />
    </StrictMode>,
  );
  pressLocate();
  await screen.findByText(ROUTE_TEXT);
  // The effect ran twice (StrictMode); the result still made one walk call and Google one request.
  expect(walk).toHaveBeenCalledTimes(1);
  expect(computeRoutes).toHaveBeenCalledTimes(1);
  // A re-render and a theme change add nothing.
  document.documentElement.setAttribute("data-theme", "dark");
  view.rerender(
    <StrictMode>
      <NearestStation />
    </StrictMode>,
  );
  publish({});
  await act(async () => {});
  document.documentElement.removeAttribute("data-theme");
  expect(walk).toHaveBeenCalledTimes(1);
  expect(computeRoutes).toHaveBeenCalledTimes(1);
  pickPlace(NEAR_MOTIJHEEL);
  await screen.findByText(ROUTE_TEXT);
  expect(walk).toHaveBeenCalledTimes(2);
  expect(computeRoutes).toHaveBeenCalledTimes(2);
});

test("METRO-114 the same fix twice is two results, two walk calls, and one request to Google", async () => {
  const { computeRoutes, walk, service } = countedRealService();
  world.service = service;
  good();
  render(<NearestStation />);
  pressLocate();
  await screen.findByText(ROUTE_TEXT);
  pressLocate();
  await act(async () => {});
  await screen.findByText(ROUTE_TEXT);
  // One request per result at the screen; the service shares the request for an identical pair.
  expect(walk).toHaveBeenCalledTimes(2);
  expect(computeRoutes).toHaveBeenCalledTimes(1);
});

test("METRO-114 exactly one request: the settled count is one without StrictMode", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  world.service = routeService(walk);
  good();
  render(<NearestStation />);
  pressLocate();
  await screen.findByText(ROUTE_TEXT);
  publish({});
  await act(async () => {});
  expect(walk).toHaveBeenCalledTimes(1);
});

test("METRO-114 a rough fix asks for no route, and neither does a rough fix with unknown accuracy", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  world.service = routeService(walk);
  geolocation((success) => success(fakePosition(23.8, 90.4, 25_000)));
  render(<NearestStation />);
  pressLocate();
  await screen.findByRole("group", { name: /found your position only roughly/u });
  expect(walk).not.toHaveBeenCalled();
  expect(world.load).not.toHaveBeenCalled();
  geolocation((success) => success(fakePosition(23.8, 90.4, Number.NaN)));
  fireEvent.click(screen.getByRole("button", { name: copy.tryAgain }));
  await screen.findByText(copy.roughUnknown.search);
  expect(walk).not.toHaveBeenCalled();
  expect(world.load).not.toHaveBeenCalled();
});

test("METRO-114 a failed route for a device fix keeps the station and the fare with the fixed copy", async () => {
  world.service = routeService(() => Promise.reject(new Error("key=abc lat=23.87")));
  good();
  render(<NearestStation />);
  pressLocate();
  expect(await screen.findByText(copy.routeUnavailable)).toBeTruthy();
  expect(heading("Uttara North")).toBeTruthy();
  expect(document.querySelector(".result__fare")).not.toBeNull();
  expect(document.body.textContent).not.toContain("key=abc");
});

test("METRO-114 Maps unavailable fails the requested route visibly and keeps the result", async () => {
  world.status = "unavailable";
  good();
  render(<NearestStation />);
  pressLocate();
  expect(await screen.findByText(copy.routeUnavailable)).toBeTruthy();
  expect(heading("Uttara North")).toBeTruthy();
});

test("METRO-114 a result replaced before the libraries arrive never makes its route request", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  world.status = "loading";
  good();
  render(<NearestStation />);
  pressLocate();
  await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  expect(screen.getByText(copy.routeLoading)).toBeTruthy();
  // The user chooses a place instead (the one current result): the device result unmounts.
  pickPlace(NEAR_MOTIJHEEL);
  publish({ status: "ready", service: routeService(walk) });
  await screen.findByText(ROUTE_TEXT);
  // Only the place's route was requested.
  expect(walk).toHaveBeenCalledTimes(1);
  // planning#371: to the place, from its nearest station.
  expect(walk.mock.calls[0]).toEqual([
    Core.baselineDataset.stations[15]?.coordinate,
    NEAR_MOTIJHEEL,
  ]);
});

test("METRO-88 a search failure shows fixed copy, location still works and a later place clears it", () => {
  render(<NearestStation />);
  act(() => fieldProps().onPlaceFailure());
  expect(screen.getByRole("alert").textContent).toBe(copy.searchUnavailable);
  pickPlace(NEAR_MOTIJHEEL);
  expect(screen.queryByText(copy.searchUnavailable)).toBeNull();
  expect(heading("Motijheel")).toBeTruthy();
});

test("METRO-113 denied: a labelled group with the search action, focus on that first action, no alert role", async () => {
  geolocation((_success, failure) => failure(denied));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.denied.search });
  expect(group.textContent).toContain(copy.denied.search);
  const action = within(group).getByRole("button", { name: copy.searchLabel });
  expect(document.activeElement).toBe(action);
  // Denied offers no Try again: the browser will not ask again.
  expect(within(group).queryAllByRole("button")).toEqual([action]);
  // The action is a button that moves focus into the search field (a hash link to a paragraph cannot).
  fireEvent.click(action);
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "fake search box" }));
  // Focus moved, so the notice is not also an alert (no double announcement).
  expect(screen.queryByRole("alert")).toBeNull();
  pickPlace(NEAR_MOTIJHEEL);
  expect(screen.queryByText(copy.denied.search)).toBeNull();
  expect(heading("Motijheel")).toBeTruthy();
});

test("METRO-113 denied with Maps unavailable has no action: focus goes to the notice itself", async () => {
  world.status = "unavailable";
  geolocation((_success, failure) => failure(denied));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.denied.pick });
  expect(within(group).queryByRole("button")).toBeNull();
  expect(document.activeElement).toBe(group);
});

test("METRO-113 a timeout and a missing API show the unavailable copy with Try again first", async () => {
  geolocation((_success, failure) => failure(timeout));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.unavailable.search });
  const retry = within(group).getByRole("button", { name: copy.tryAgain });
  expect(document.activeElement).toBe(retry);
  const search = within(group).getByRole("button", { name: copy.searchLabel });
  // The order inside the notice: Try again, then Search for a place.
  expect(retry.compareDocumentPosition(search)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
});

test("METRO-113 Try again asks again, keeps focus on a control and the second answer replaces the notice", async () => {
  const answers: PositionErrorCallback[] = [];
  const successes: PositionCallback[] = [];
  geolocation((success, failure) => {
    successes.push(success);
    answers.push(failure);
  });
  render(<NearestStation />);
  pressLocate();
  act(() => answers[0]?.(timeout));
  const retry = await screen.findByRole("button", { name: copy.tryAgain });
  retry.focus();
  fireEvent.click(retry);
  // The notice that held focus is gone; focus stays on the stable button, not on <body>.
  expect(screen.queryByRole("group", { name: copy.unavailable.search })).toBeNull();
  expect(document.activeElement).toBe(screen.getByRole("button", { name: copy.locateButton }));
  expect(successes).toHaveLength(2);
  act(() => successes[1]?.(fakePosition(23.87, 90.367, 20)));
  expect(await screen.findByRole("heading", { level: 2, name: "Uttara North" })).toBeTruthy();
  expect(screen.queryByRole("group", { name: copy.unavailable.search })).toBeNull();
});

test("METRO-113 locating: an output status with the looping mark and the handoff text, the button stays focusable", () => {
  geolocation(() => {});
  const onSettle = vi.fn<() => void>();
  render(<NearestStation onSettle={onSettle} />);
  const button = screen.getByRole<HTMLButtonElement>("button", { name: copy.locateButton });
  fireEvent.click(button);
  // aria-disabled, not disabled: the button keeps focus and its place in the order while it works.
  expect(button.disabled).toBe(false);
  expect(button.getAttribute("aria-disabled")).toBe("true");
  const status = locatingStatus();
  expect(status.textContent).toContain(copy.locating);
  expect(status.textContent).toContain(copy.locatingSub);
  expect(status.querySelector("svg.mark--searching")?.getAttribute("aria-hidden")).toBe("true");
  expect(onSettle).toHaveBeenCalledTimes(1);
});

test("METRO-113 the status region is mounted and empty before locating, and the same node fills", () => {
  geolocation(() => {});
  render(<NearestStation />);
  const status = locatingStatus();
  expect(status.textContent).toBe("");
  expect(status.className).toBe("visually-hidden");
  pressLocate();
  expect(locatingStatus()).toBe(status);
  expect(status.textContent).toContain(copy.locating);
  expect(status.className).toBe("status");
});

test("METRO-113 a locating that never answers ends as unavailable after the watchdog, with Try again", async () => {
  vi.useFakeTimers();
  try {
    geolocation(() => {});
    render(<NearestStation />);
    pressLocate();
    expect(locatingStatus().textContent).toContain(copy.locating);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(WATCHDOG_MS);
    });
    expect(locatingStatus().textContent).toBe("");
    const group = screen.getByRole("group", { name: copy.unavailable.search });
    expect(document.activeElement).toBe(within(group).getByRole("button", { name: copy.tryAgain }));
  } finally {
    vi.useRealTimers();
  }
});

test("METRO-113 a station pick cancels a locating in flight: a late fix is ignored (no result, focus, sheet or callback)", async () => {
  const successes: PositionCallback[] = [];
  geolocation((success) => {
    successes.push(success);
  });
  const onLocation = vi.fn<(outcome: LocationOutcome | null) => void>();
  const onSettle = vi.fn<() => void>();
  const view = render(<NearestStation onLocation={onLocation} onSettle={onSettle} />);
  pressLocate();
  expect(locatingStatus().textContent).toContain(copy.locating);
  expect(onSettle).toHaveBeenCalledTimes(1);
  const other = document.body.appendChild(document.createElement("button"));
  other.focus();
  view.rerender(<NearestStation onLocation={onLocation} onSettle={onSettle} pickSeq={1} />);
  // The status is gone at once; the answer arrives later and changes nothing.
  expect(locatingStatus().textContent).toBe("");
  await act(async () => {
    successes[0]?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(onLocation).not.toHaveBeenCalled();
  expect(onSettle).toHaveBeenCalledTimes(1);
  expect(document.querySelector(".result")).toBeNull();
  expect(document.activeElement).toBe(other);
  other.remove();
});

test("METRO-113 the locating status is the only status of its concern and holds no control", () => {
  geolocation(() => {});
  render(<NearestStation />);
  pressLocate();
  // The place-search notice has its own (empty) status region; only the locating one has text.
  const statuses = screen.getAllByRole("status").filter((node) => node.textContent !== "");
  expect(statuses).toHaveLength(1);
  expect(within(must(statuses[0])).queryByRole("button")).toBeNull();
});

test("METRO-88 a stale route answer for an earlier place is never shown for a later one", async () => {
  const resolvers: ((value: WalkingRoute) => void)[] = [];
  world.service = routeService(
    () =>
      new Promise<WalkingRoute>((resolve) => {
        resolvers.push(resolve);
      }),
  );
  render(<NearestStation />);
  pickPlace(NEAR_UTTARA_NORTH);
  pickPlace(NEAR_MOTIJHEEL);
  await act(async () => {
    resolvers[0]?.(route(111, 600));
    await Promise.resolve();
  });
  expect(screen.queryByText(/about 110 m/u)).toBeNull();
  expect(screen.getByText(copy.routeLoading)).toBeTruthy();
  await act(async () => {
    resolvers[1]?.(route(222, 120));
    await Promise.resolve();
  });
  expect(screen.getByText(summary("2 min walk, about 220 m"))).toBeTruthy();
});

test("METRO-88 a late route failure for an earlier place is ignored", async () => {
  const rejecters: ((reason: unknown) => void)[] = [];
  world.service = routeService(
    () =>
      new Promise<WalkingRoute>((_resolve, reject) => {
        rejecters.push(reject);
      }),
  );
  render(<NearestStation />);
  pickPlace(NEAR_UTTARA_NORTH);
  pickPlace(NEAR_MOTIJHEEL);
  await act(async () => {
    rejecters[0]?.(new Error("late"));
    await Promise.resolve();
  });
  expect(screen.queryByText(copy.routeUnavailable)).toBeNull();
});

test("METRO-88 a new result takes focus on its heading, even at the same point", () => {
  render(<NearestStation />);
  pickPlace(NEAR_MOTIJHEEL);
  expect(document.activeElement).toBe(heading("Motijheel"));
  pickPlace(NEAR_UTTARA_NORTH);
  expect(document.activeElement).toBe(heading("Uttara North"));
  must(document.querySelector<HTMLElement>(":focus")).blur();
  pickPlace(NEAR_UTTARA_NORTH);
  expect(document.activeElement).toBe(heading("Uttara North"));
});

/** A geolocation whose answer the test gives later. */
const pending: { success: PositionCallback | null } = { success: null };

test("METRO-88 a position fix that arrives after a place was chosen does not overwrite it", async () => {
  geolocation((success) => {
    pending.success = success;
  });
  render(<NearestStation />);
  pressLocate();
  pickPlace(NEAR_MOTIJHEEL);
  await act(async () => {
    pending.success?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(heading("Motijheel")).toBeTruthy();
  expect(screen.queryByText(copy.locating)).toBeNull();
});

test("METRO-88 a place chosen after a position fix wins, and a denial after a place changes nothing", async () => {
  geolocation((success) => success(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng)));
  render(<NearestStation />);
  pressLocate();
  expect(await screen.findByRole("heading", { level: 2, name: "Uttara North" })).toBeTruthy();
  pickPlace(NEAR_MOTIJHEEL);
  expect(heading("Motijheel")).toBeTruthy();
  geolocation((_success, failure) => failure(denied));
  pressLocate();
  pickPlace(NEAR_UTTARA_NORTH);
  await act(async () => {
    await Promise.resolve();
  });
  expect(screen.queryByText(copy.denied.search)).toBeNull();
  expect(heading("Uttara North")).toBeTruthy();
});

test("METRO-88 a late position fix does not pull focus out of the search box the user is typing in", async () => {
  geolocation((success) => {
    pending.success = success;
  });
  const onSettle = vi.fn<() => void>();
  render(<NearestStation onSettle={onSettle} />);
  pressLocate();
  const box = screen.getByRole("textbox", { name: "fake search box" });
  box.focus();
  expect(onSettle).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.success?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(heading("Uttara North")).toBeTruthy();
  expect(document.activeElement).toBe(box);
  // The sheet is not moved under the user's hands either: only the locating snap happened.
  expect(onSettle).toHaveBeenCalledTimes(1);
});

test("METRO-88 a place chosen in the search box still moves focus to the result, and a later fix elsewhere does too", async () => {
  geolocation((success) => success(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng)));
  render(<NearestStation />);
  screen.getByRole("textbox", { name: "fake search box" }).focus();
  pickPlace(NEAR_MOTIJHEEL);
  expect(document.activeElement).toBe(heading("Motijheel"));
  pressLocate();
  const fixed = await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  expect(document.activeElement).toBe(fixed);
});

test("METRO-88 where a button click leaves focus in the search box, the fix still takes focus", async () => {
  geolocation((success) => {
    pending.success = success;
  });
  render(<NearestStation />);
  const box = screen.getByRole("textbox", { name: "fake search box" });
  box.focus();
  // Safari and macOS Firefox do not move focus to a clicked button; fireEvent.click does not either.
  pressLocate();
  expect(document.activeElement).toBe(box);
  await act(async () => {
    pending.success?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(document.activeElement).toBe(heading("Uttara North"));
});

test("METRO-88 typing in the search box after the click still wins over a late fix", async () => {
  geolocation((success) => {
    pending.success = success;
  });
  render(<NearestStation />);
  const box = screen.getByRole("textbox", { name: "fake search box" });
  box.focus();
  pressLocate();
  fireEvent.keyDown(box, { key: "m" });
  await act(async () => {
    pending.success?.(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng));
    await Promise.resolve();
  });
  expect(heading("Uttara North")).toBeTruthy();
  expect(document.activeElement).toBe(box);
});

function fixWithAccuracy(accuracy: number): void {
  geolocation((success) => success(fakePosition(23.87, 90.367, accuracy)));
}

test("METRO-103 a coarse fix shows the rough-location notice, no station, no pin and no route request", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  world.service = routeService(walk);
  fixWithAccuracy(25_000);
  const onLocation = vi.fn<(outcome: LocationOutcome | null) => void>();
  render(<NearestStation onLocation={onLocation} />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.roughKnown("about 25 km").search });
  expect(group.textContent).toContain("with an error of about 25 km");
  expect(document.activeElement).toBe(within(group).getByRole("button", { name: copy.tryAgain }));
  expect(screen.queryByRole("heading", { name: copy.resultHeading })).toBeNull();
  expect(document.querySelector(".result")).toBeNull();
  expect(walk).not.toHaveBeenCalled();
  // No highlight and no pin: the only report is the clearing one.
  expect(onLocation).toHaveBeenCalledTimes(1);
  expect(onLocation).toHaveBeenCalledWith(null);
  // The consent line and the place search stay.
  expect(screen.getByText(copy.consent)).toBeTruthy();
  expect(captured.props).not.toBeNull();
});

test("METRO-103 a rough fix clears an earlier result, and a place chosen afterwards works", async () => {
  fixWithAccuracy(25_000);
  render(<NearestStation />);
  pickPlace(NEAR_MOTIJHEEL);
  pressLocate();
  expect(
    await screen.findByRole("group", { name: copy.roughKnown("about 25 km").search }),
  ).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "Motijheel" })).toBeNull();
  pickPlace(NEAR_UTTARA_NORTH);
  expect(document.querySelector(".notice")).toBeNull();
  expect(heading("Uttara North")).toBeTruthy();
});

test("METRO-113 a rough fix that arrives while the user types does not take focus or the sheet, and is an alert", async () => {
  const fixCallbacks: PositionCallback[] = [];
  geolocation((success) => {
    fixCallbacks.push(success);
  });
  const onSettle = vi.fn<() => void>();
  render(<NearestStation onSettle={onSettle} />);
  pressLocate();
  const input = screen.getByLabelText("fake search box");
  act(() => input.focus());
  expect(document.activeElement).toBe(input);
  act(() => fixCallbacks[0]?.(fakePosition(23.87, 90.367, 25_000)));
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain(copy.roughKnown("about 25 km").search);
  expect(document.activeElement).toBe(input);
  expect(onSettle).toHaveBeenCalledTimes(1);
});

test("METRO-103 an earlier in-flight route can never appear after a rough fix clears the origin", async () => {
  const resolvers: ((value: WalkingRoute) => void)[] = [];
  const walk = vi.fn<RouteService["walk"]>(
    () =>
      new Promise<WalkingRoute>((resolve) => {
        resolvers.push(resolve);
      }),
  );
  world.service = routeService(walk);
  fixWithAccuracy(25_000);
  render(<NearestStation />);
  pickPlace(NEAR_UTTARA_NORTH);
  expect(walk).toHaveBeenCalledTimes(1);
  pressLocate();
  await screen.findByText(copy.roughKnown("about 25 km").search);
  await act(async () => {
    resolvers[0]?.(route(1234, 900));
    await Promise.resolve();
  });
  expect(screen.queryByText("1.23 km, 15 min")).toBeNull();
  expect(screen.queryByText(copy.routeLoading)).toBeNull();
  expect(document.querySelector(".result")).toBeNull();
  expect(walk).toHaveBeenCalledTimes(1);
});

test("METRO-113 a late denial while the user types does not take focus but is an alert", async () => {
  const fixCallbacks: PositionErrorCallback[] = [];
  geolocation((_success, failure) => {
    fixCallbacks.push(failure);
  });
  render(<NearestStation />);
  pressLocate();
  const input = screen.getByLabelText("fake search box");
  act(() => input.focus());
  act(() => fixCallbacks[0]?.(denied));
  expect((await screen.findByRole("alert")).textContent).toContain(copy.denied.search);
  expect(document.activeElement).toBe(input);
});

test("METRO-113 a suppressed location result is hidden and comes back only with a new result", () => {
  const view = render(<NearestStation />);
  pickPlace(NEAR_MOTIJHEEL);
  expect(heading("Motijheel")).toBeTruthy();
  view.rerender(<NearestStation suppressed />);
  expect(screen.queryByRole("heading", { name: "Motijheel" })).toBeNull();
  expect(document.querySelector(".result")).toBeNull();
  view.rerender(<NearestStation suppressed={false} />);
  expect(heading("Motijheel")).toBeTruthy();
});

test("METRO-113 locating and every notice or result ask the sheet to settle at half", async () => {
  const onSettle = vi.fn<() => void>();
  geolocation((_success, failure) => failure(timeout));
  render(<NearestStation onSettle={onSettle} />);
  pressLocate();
  await screen.findByRole("group", { name: copy.unavailable.search });
  // Locating, then the error.
  expect(onSettle).toHaveBeenCalledTimes(2);
  pickPlace(NEAR_MOTIJHEEL);
  expect(onSettle).toHaveBeenCalledTimes(3);
});

test("METRO-114 typing in the place search tells the screen, focus alone does not", () => {
  const engage = vi.fn<() => void>();
  render(<NearestStation onSearchEngage={engage} />);
  const box = screen.getByRole("textbox", { name: "fake search box" });
  act(() => box.focus());
  act(() => screen.getByRole("button", { name: copy.locateButton }).focus());
  expect(engage).not.toHaveBeenCalled();
  fireEvent.input(box, { target: { value: "mot" } });
  expect(engage).toHaveBeenCalledTimes(1);
});

function setOnline(value: boolean | null): void {
  if (value === null) Reflect.deleteProperty(navigator, "onLine");
  else Object.defineProperty(navigator, "onLine", { configurable: true, value });
}

// METRO-120: a notice's suggested next step names only what is available right now.
const NOTICE_CASES = [
  {
    name: "denied",
    arrange: (): void => geolocation((_success, failure) => failure(denied)),
    variants: copy.denied,
    retry: false,
  },
  {
    name: "unavailable",
    arrange: (): void => geolocation((_success, failure) => failure(timeout)),
    variants: copy.unavailable,
    retry: true,
  },
  {
    name: "rough",
    arrange: (): void => fixWithAccuracy(25_000),
    variants: copy.roughKnown("about 25 km"),
    retry: true,
  },
  {
    name: "rough-unknown",
    arrange: (): void => fixWithAccuracy(Number.NaN),
    variants: copy.roughUnknown,
    retry: true,
  },
  {
    name: "outside",
    arrange: (): void =>
      geolocation((success) => success(fakePosition(OPEN_OCEAN.lat, OPEN_OCEAN.lng, 20))),
    variants: copy.outside,
    retry: false,
  },
] as const;

for (const item of NOTICE_CASES) {
  test(`METRO-120 ${item.name} with place search available: search step, search action, focus on the first action`, async () => {
    item.arrange();
    render(<NearestStation />);
    pressLocate();
    const group = await screen.findByRole("group", { name: item.variants.search });
    expect(group.textContent).toBe(
      item.variants.search + (item.retry ? copy.tryAgain : "") + copy.searchLabel,
    );
    const first = within(group).getAllByRole("button")[0];
    expect(document.activeElement).toBe(first);
    expect(first?.textContent).toBe(item.retry ? copy.tryAgain : copy.searchLabel);
    expect(within(group).getByRole("button", { name: copy.searchLabel })).toBeTruthy();
  });

  test(`METRO-120 ${item.name} with place search unavailable: pick step, no search action, focus follows`, async () => {
    world.status = "unavailable";
    item.arrange();
    render(<NearestStation />);
    pressLocate();
    const group = await screen.findByRole("group", { name: item.variants.pick });
    expect(group.textContent).toBe(item.variants.pick + (item.retry ? copy.tryAgain : ""));
    expect(group.textContent).not.toMatch(/search/iu);
    expect(within(group).queryByRole("button", { name: copy.searchLabel })).toBeNull();
    // Try again first when there is one; denied has no action, so the notice itself takes focus.
    expect(document.activeElement).toBe(
      item.retry ? within(group).getByRole("button", { name: copy.tryAgain }) : group,
    );
  });
}

test("METRO-120 no connection: the notice names picking a station until the connection returns", async () => {
  setOnline(false);
  try {
    geolocation((_success, failure) => failure(denied));
    render(<NearestStation />);
    pressLocate();
    const group = await screen.findByRole("group", { name: copy.denied.pick });
    expect(within(group).queryByRole("button")).toBeNull();
    // The online event while the notice shows: the text and the action follow, and stay true.
    setOnline(true);
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    const back = screen.getByRole("group", { name: copy.denied.search });
    expect(back.textContent).toBe(copy.denied.search + copy.searchLabel);
    expect(screen.queryByText(copy.denied.pick)).toBeNull();
  } finally {
    setOnline(null);
  }
});

test("METRO-120 place search failing while a notice shows swaps its step, drops the action and keeps focus in the notice", async () => {
  geolocation((_success, failure) => failure(timeout));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.unavailable.search });
  const action = within(group).getByRole("button", { name: copy.searchLabel });
  act(() => action.focus());
  publish({ status: "unavailable" });
  const now = screen.getByRole("group", { name: copy.unavailable.pick });
  expect(within(now).queryByRole("button", { name: copy.searchLabel })).toBeNull();
  expect(screen.queryByText(copy.unavailable.search)).toBeNull();
  expect(document.activeElement).toBe(now);
});

test("METRO-120 place search failing while focus is on the page takes no focus, even with a notice showing", async () => {
  geolocation((_success, failure) => failure(timeout));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.unavailable.search });
  const action = within(group).getByRole("button", { name: copy.searchLabel });
  // The action had focus, then the user clicked the blank page: focus is on the body.
  act(() => action.focus());
  act(() => action.blur());
  expect(document.activeElement).toBe(document.body);
  publish({ status: "unavailable" });
  const now = screen.getByRole("group", { name: copy.unavailable.pick });
  expect(document.activeElement).toBe(document.body);
  expect(document.activeElement).not.toBe(now);
});

test("METRO-120 place search failing leaves focus alone when it already moved to another control as the action left", async () => {
  captured.handFocusWhenUnavailable = true;
  geolocation((_success, failure) => failure(timeout));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.unavailable.search });
  act(() => within(group).getByRole("button", { name: copy.searchLabel }).focus());
  publish({ status: "unavailable" });
  const now = screen.getByRole("group", { name: copy.unavailable.pick });
  expect(document.activeElement).not.toBe(now);
  // The field handed focus to the page's first button as the action left; the notice did not take it back. Since
  // planning#355 the first button is the one Use my location beside the field, before the notice.
  const first = must(document.querySelector<HTMLElement>("button"));
  expect(document.activeElement).toBe(first);
  expect(first.getAttribute("aria-label")).toBe(copy.locateButton);
});

test("METRO-163 a station chosen in the field is handed to the screen with how it was chosen", () => {
  const onPickStation = vi.fn<(station: Station, source: "keyboard" | "pointer") => void>();
  render(<NearestStation onPickStation={onPickStation} />);
  const [station] = fieldProps().stations;
  if (station === undefined) throw new Error("no station");
  act(() => fieldProps().onStation(station, "pointer"));
  expect(onPickStation).toHaveBeenCalledExactlyOnceWith(station, "pointer");
});

test("METRO-163 a station chosen with no screen listening does nothing", () => {
  render(<NearestStation />);
  const [station] = fieldProps().stations;
  if (station === undefined) throw new Error("no station");
  expect(() => act(() => fieldProps().onStation(station, "keyboard"))).not.toThrow();
});

test("planning#355 the field draws no locate twin: the screen's one Use my location sits beside it", async () => {
  geolocation((success) => success(fakePosition(NEAR_UTTARA_NORTH.lat, NEAR_UTTARA_NORTH.lng, 20)));
  render(<NearestStation />);
  expect(fieldProps().onLocate).toBeUndefined();
  expect(screen.getAllByRole("button", { name: copy.locateButton })).toHaveLength(1);
  pressLocate();
  expect(await screen.findByRole("heading", { level: 2, name: "Uttara North" })).toBeTruthy();
});

test("METRO-163 the search action in a notice moves focus into the one field", async () => {
  geolocation((_success, failure) => failure(denied));
  render(<NearestStation />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.denied.search });
  fireEvent.click(within(group).getByRole("button", { name: copy.searchLabel }));
  expect(document.activeElement).toBe(document.getElementById("place-search-input"));
});

test("planning#336 a device fix outside Dhaka shows the out-of-area notice: no station, no pin, no route", async () => {
  const walk = vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900)));
  world.service = routeService(walk);
  geolocation((success) => success(fakePosition(OPEN_OCEAN.lat, OPEN_OCEAN.lng, 20)));
  const onLocation = vi.fn<(outcome: LocationOutcome | null) => void>();
  const onPickStation = vi.fn<(station: Station, source: "keyboard" | "pointer") => void>();
  render(<NearestStation onLocation={onLocation} onPickStation={onPickStation} />);
  pressLocate();
  const group = await screen.findByRole("group", { name: copy.outside.search });
  expect(document.activeElement).toBe(
    within(group).getByRole("button", { name: copy.searchLabel }),
  );
  expect(screen.queryByRole("heading", { name: copy.resultHeading })).toBeNull();
  expect(document.querySelector(".result")).toBeNull();
  expect(screen.queryByText(/km/u)).toBeNull();
  expect(walk).not.toHaveBeenCalled();
  expect(onLocation).toHaveBeenCalledExactlyOnceWith(null);
  // The station picker stays usable: a pick still reaches the screen.
  const [first] = Core.baselineDataset.stations;
  act(() => fieldProps().onStation(must(first), "keyboard"));
  expect(onPickStation).toHaveBeenCalledExactlyOnceWith(first, "keyboard");
});

test("planning#336, planning#348 c1 a place outside Dhaka shows its notice, clears the earlier result and asks for no route", () => {
  // The route never answers, so the earlier result changes nothing after the test.
  const walk = vi.fn<RouteService["walk"]>(() => new Promise<WalkingRoute>(() => {}));
  world.service = routeService(walk);
  const onLocation = vi.fn<(outcome: LocationOutcome | null) => void>();
  render(<NearestStation onLocation={onLocation} />);
  pickPlace(NEAR_MOTIJHEEL);
  expect(heading("Motijheel")).toBeTruthy();
  expect(walk).toHaveBeenCalledTimes(1);
  act(() => fieldProps().onPlaceFailure());
  pickPlace(OPEN_OCEAN);
  // The user just searched for a place: the notice does not tell them to search for one instead.
  const group = screen.getByRole("group", { name: copy.outsidePlace.search });
  expect(copy.outsidePlace.search).not.toContain("Search for a place");
  expect(document.activeElement).toBe(
    within(group).getByRole("button", { name: copy.searchLabel }),
  );
  expect(screen.queryByRole("heading", { name: "Motijheel" })).toBeNull();
  expect(screen.queryByText(copy.searchUnavailable)).toBeNull();
  expect(walk).toHaveBeenCalledTimes(1);
  // A chosen place is the new current result: "no station", so the screen drops a picked station too.
  expect(onLocation).toHaveBeenLastCalledWith({
    stationId: null,
    position: null,
    origin: null,
  });
  // A place in Dhaka afterwards replaces the notice with its result.
  pickPlace(NEAR_UTTARA_NORTH);
  expect(screen.queryByText(copy.outsidePlace.search)).toBeNull();
  expect(heading("Uttara North")).toBeTruthy();
});

test("planning#336 a place outside Dhaka with place search unavailable names the station step and takes focus itself", () => {
  world.status = "unavailable";
  render(<NearestStation />);
  pickPlace(OPEN_OCEAN);
  const group = screen.getByRole("group", { name: copy.outsidePlace.pick });
  expect(within(group).queryByRole("button")).toBeNull();
  expect(document.activeElement).toBe(group);
});

test("planning#336 a late out-of-area fix while the user types takes no focus and is an alert", async () => {
  let answer: (() => void) | null = null;
  geolocation((success) => {
    answer = () => success(fakePosition(OPEN_OCEAN.lat, OPEN_OCEAN.lng, 20));
  });
  render(<NearestStation />);
  pressLocate();
  const box = screen.getByRole("textbox", { name: "fake search box" });
  act(() => box.focus());
  await act(async () => {
    must<() => void>(answer)();
    await Promise.resolve();
  });
  expect((await screen.findByRole("alert")).textContent).toContain(copy.outside.search);
  expect(document.activeElement).toBe(box);
});

test("planning#355 the start field opens the search for another start; Back returns; a new place routes from it", async () => {
  world.service = routeService(
    vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900))),
  );
  render(<NearestStation />);
  pickPlace(NEAR_UTTARA_NORTH);
  await act(async () => {});
  expect(document.activeElement).toBe(heading("Uttara North"));
  // The directions card replaces the search: the end names the chosen place, where the route ends (planning#371).
  expect(screen.queryByRole("textbox", { name: "fake search box" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /Sample Place, change the end/u }));
  expect(screen.getByRole("textbox", { name: "fake search box" })).toBeTruthy();
  expect(fieldProps().focusOnMount).toBe(true);
  // The result stays in the sheet while the start is being changed.
  expect(heading("Uttara North")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: copy.backToDirections }));
  expect(screen.queryByRole("textbox", { name: "fake search box" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: /change the end/u }));
  pickPlace(NEAR_MOTIJHEEL, "Other Place");
  await act(async () => {});
  expect(document.activeElement).toBe(heading("Motijheel"));
  expect(screen.getByRole("button", { name: /Other Place, change the end/u })).toBeTruthy();
});

test("planning#355 a device fix starts at Your location; the sheet reports content only while there is some", async () => {
  good();
  const onSheet = vi.fn<(has: boolean) => void>();
  render(<NearestStation onSheet={onSheet} />);
  expect(onSheet).toHaveBeenLastCalledWith(false);
  pressLocate();
  await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  expect(screen.getByRole("button", { name: /Your location, change the start/u })).toBeTruthy();
  expect(onSheet).toHaveBeenLastCalledWith(true);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: copy.close }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  expect(onSheet).toHaveBeenLastCalledWith(false);
  expect(screen.queryByRole("heading", { level: 2, name: "Uttara North" })).toBeNull();
});

test("planning#355 Back to directions puts focus on the start field; a station picked while editing leaves no Back", async () => {
  world.service = routeService(
    vi.fn<RouteService["walk"]>(() => Promise.resolve(route(1234, 900))),
  );
  const onPickStation = vi.fn<(station: Station, source: "keyboard" | "pointer") => void>();
  const { rerender } = render(<NearestStation onPickStation={onPickStation} />);
  pickPlace(NEAR_UTTARA_NORTH);
  await act(async () => {});
  fireEvent.click(screen.getByRole("button", { name: /Sample Place, change the end/u }));
  fireEvent.click(screen.getByRole("button", { name: copy.backToDirections }));
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: /Sample Place, change the end/u }),
  );
  fireEvent.click(screen.getByRole("button", { name: /Sample Place, change the end/u }));
  const [station] = fieldProps().stations;
  if (station === undefined) throw new Error("no station");
  act(() => fieldProps().onStation(station, "keyboard"));
  expect(onPickStation).toHaveBeenCalledTimes(1);
  // The screen makes the pick the current result (suppressing the directions): no stale Back remains.
  rerender(<NearestStation onPickStation={onPickStation} suppressed />);
  expect(screen.queryByRole("button", { name: copy.backToDirections })).toBeNull();
});

test("planning#371 each new result starts in its own direction, whichever way the last one was swapped", async () => {
  good();
  render(<NearestStation />);
  pickPlace(NEAR_MOTIJHEEL);
  fireEvent.click(screen.getByRole("button", { name: copy.swap }));
  expect(screen.getByRole("button", { name: "From: Sample Place, change the start" })).toBeTruthy();
  // The device position after a swapped place: from the rider to the station.
  pressLocate();
  expect(
    await screen.findByRole("button", { name: "From: Your location, change the start" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: copy.swap }));
  expect(screen.getByRole("button", { name: "To: Your location, change the end" })).toBeTruthy();
  // A place after a swapped device position, and after a swapped place: from the station to the place.
  for (const name of ["Second Place", "Third Place"]) {
    fireEvent.click(screen.getByRole("button", { name: /, change the (?:start|end)$/u }));
    pickPlace(NEAR_MOTIJHEEL, name);
    expect(screen.getByRole("button", { name: `To: ${name}, change the end` })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: copy.swap }));
  }
});
