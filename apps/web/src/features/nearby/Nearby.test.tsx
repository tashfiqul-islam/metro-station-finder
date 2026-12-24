import { walkingDistanceMeters } from "@metro/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { ComponentType, ReactNode } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { assertNoUnexpectedConsoleError } from "../../../test-support/console-guard";
import { COLD_GRAPH_MS } from "../../../test-support/lazy";
import { stubMatchMedia } from "../../../test-support/match-media";
import { settleShell } from "../../../test-support/shell";
import { MapsContext } from "../../adapters/maps/context";
import type { WalkingRoute } from "../../adapters/maps/context";
import { MapsProvider } from "../../adapters/maps/provider";
import { AppShell } from "../../shell/AppShell";
import MapLayer from "../../shell/map/MapLayer";
import { NO_OVERLAY } from "../../shell/map/overlay";
import type { MapOverlay } from "../../shell/map/overlay";
import { MapOverlayContext } from "../../shell/map/overlay-context";
import { fakePosition } from "../nearest-station/geolocation-fakes";
import Nearby from "./Nearby";

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await settleShell();
}, COLD_GRAPH_MS);
afterEach(() => {
  cleanup();
  // A station picked in one test would be a recent station of the next (planning#308).
  localStorage.clear();
  Reflect.deleteProperty(navigator, "geolocation");
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function noop(): void {}

/** A ready provider (no key in tests): places are available, so the field offers them. */
function ReadyMaps({ children }: { readonly children: ReactNode }) {
  return (
    <MapsContext
      value={{
        status: "ready",
        routes: null,
        places: {
          suggest: () => Promise.resolve([]),
          choose: () => Promise.reject(new Error("no")),
          abandon: noop,
        },
        load: noop,
      }}
    >
      {children}
    </MapsContext>
  );
}

/**
 * The screen inside the shell the way `AppRoutes` wires it: one Maps provider above, and the screen's overlay
 * drawn by the shell's map layer.
 */
function Harness({
  mounted = true,
  initialSnap,
  Maps = MapsProvider,
}: {
  readonly Maps?: ComponentType<{ readonly children: ReactNode }>;
  readonly mounted?: boolean;
  readonly initialSnap?: "peek" | "half" | "full";
}) {
  const [overlay, setOverlay] = useState<MapOverlay>(NO_OVERLAY);
  return (
    <Maps>
      <AppShell
        layout="map"
        map={<MapLayer overlay={overlay} />}
        {...(initialSnap === undefined ? {} : { initialSnap })}
      >
        <MapOverlayContext value={setOverlay}>{mounted ? <Nearby /> : null}</MapOverlayContext>
      </AppShell>
    </Maps>
  );
}

/** planning#355: over the directions view the search opens from the start field, as in Google Maps. */
function openSearch(): void {
  const start = screen.queryByRole("button", { name: /change the (?:start|end)/u });
  if (start !== null) fireEvent.click(start);
}
const combo = (): HTMLElement => {
  openSearch();
  return screen.getByRole("combobox", { name: "Search a place or station" });
};

test("METRO-112 the shell's map slot shows the line map, nothing highlighted yet", () => {
  render(<Harness />);
  const map = screen.getByRole("application", { name: "Schematic map of MRT Line 6" });
  expect(map.closest(".app__map")).not.toBeNull();
  expect(screen.getByRole("list", { name: /^Stations on MRT Line 6/u }).textContent).not.toContain(
    "highlighted",
  );
});

test("METRO-112 picking a station highlights it on the map", () => {
  render(<Harness />);
  fireEvent.change(combo(), { target: { value: "farm" } });
  fireEvent.keyDown(combo(), { key: "Enter" });
  const items = screen
    .getAllByRole("listitem")
    .filter((item) => item.textContent.includes("Farmgate"));
  expect(items.some((item) => item.textContent === "Farmgate, highlighted")).toBe(true);
  expect(
    screen.getByRole("application", { name: "Schematic map of MRT Line 6" }).textContent,
  ).toContain("Farmgate");
});

test("METRO-177 the map is the shell's: it stays, the same element, when the screen goes", () => {
  const { rerender } = render(<Harness />);
  const map = screen.getByRole("application", { name: "Schematic map of MRT Line 6" });
  rerender(<Harness mounted={false} />);
  expect(screen.getByRole("application", { name: "Schematic map of MRT Line 6" })).toBe(map);
});

test("METRO-112 the one search field comes before the location button, and the map region follows the panel", () => {
  render(<Harness />);
  const picker = combo();
  const order = picker.compareDocumentPosition(locate());
  expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  // Header, then panel handle, then the screen; the map region comes after the panel.
  const main = screen.getByRole("main");
  const region = screen.getByRole("region", { name: "Line map" });
  expect(main.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test("METRO-112 Show on map moves keyboard focus to the map", () => {
  render(<Harness />);
  fireEvent.change(combo(), { target: { value: "farm" } });
  fireEvent.keyDown(combo(), { key: "Enter" });
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
  });
  expect(document.activeElement).toBe(
    screen.getByRole("application", { name: "Schematic map of MRT Line 6" }),
  );
});

test("METRO-115 Show on map from a full sheet focuses the map only after the sheet has left full", () => {
  render(<Harness />);
  fireEvent.change(combo(), { target: { value: "farm" } });
  fireEvent.keyDown(combo(), { key: "Enter" });
  // planning#355: a pick peeks, so two steps make the sheet full.
  fireEvent.click(screen.getByRole("button", { name: "Make panel larger" }));
  fireEvent.click(screen.getByRole("button", { name: "Make panel larger" }));
  expect(document.querySelector(".app")?.getAttribute("data-snap")).toBe("full");
  // A hidden map (full sheet) cannot take focus: record the sheet snap at the moment focus is asked for.
  const snaps: (string | null | undefined)[] = [];
  const focus = vi.spyOn(SVGElement.prototype, "focus").mockImplementation(() => {
    snaps.push(document.querySelector(".app")?.getAttribute("data-snap"));
  });
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
  });
  expect(snaps).toEqual(["peek"]);
  focus.mockRestore();
});

test("METRO-112 Show on map does not fail when the map has not loaded", () => {
  render(
    <MapOverlayContext value={vi.fn<(overlay: MapOverlay) => void>()}>
      <AppShell>
        <Nearby />
      </AppShell>
    </MapOverlayContext>,
  );
  fireEvent.change(combo(), { target: { value: "farm" } });
  fireEvent.keyDown(combo(), { key: "Enter" });
  fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
  expect(screen.getByRole("heading", { level: 2, name: "Farmgate" })).toBeTruthy();
});

// METRO-113: exactly one current result.

function geolocation(accuracy: number, lat = 23.87, lng = 90.367): void {
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => success(fakePosition(lat, lng, accuracy)),
    },
  });
}

function must<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error("missing");
  return value;
}
/** The screen's one "Use my location" button, beside the field (planning#355: the field draws no twin). */
const locate = (): HTMLElement => {
  openSearch();
  return must(document.querySelector<HTMLElement>("button.ns-locate"));
};
const mapDesc = (): string => document.querySelector(".line-map svg desc")?.textContent ?? "";
const resultHeadings = (): string[] =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .filter((h) => h.getAttribute("tabindex") === "-1")
    .map((h) => h.textContent);
const sheet = (): string =>
  screen.getByRole("button", { name: /^Resize panel\./u }).getAttribute("aria-label") ?? "";
/** The locating status: the screen's own `output` after the search card (the shell and the field have theirs). */
const locatingStatus = (): HTMLElement =>
  must(document.querySelector<HTMLElement>(".ns-search ~ output"));
/** Lets the map's passive effect run: `findBy*` can resolve before it. */
async function flush(): Promise<void> {
  await act(async () => {});
}
const follows = (a: Node, b: Node): boolean =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
function pick(text: string): void {
  fireEvent.change(combo(), { target: { value: text } });
  fireEvent.keyDown(combo(), { key: "Enter" });
}

test("planning#355 a location fix shows one result, the highlight and the user pin, and the sheet peeks", async () => {
  geolocation(20);
  render(<Harness initialSnap="peek" />);
  expect(document.querySelector(".app")?.getAttribute("data-sheet")).toBe("none");
  fireEvent.click(locate());
  const heading = await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  expect(document.activeElement).toBe(heading);
  await flush();
  expect(resultHeadings()).toEqual(["Uttara North"]);
  expect(mapDesc()).toContain("Highlighted: Uttara North.");
  expect(mapDesc()).toContain("Your position is shown.");
  expect(sheet()).toContain("peek");
});

test("METRO-113 order A: a station picked after a location result replaces it (one heading, highlight, no pin, focus)", async () => {
  geolocation(20);
  render(<Harness />);
  fireEvent.click(locate());
  await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  pick("farm");
  expect(resultHeadings()).toEqual(["Farmgate"]);
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Farmgate" }));
  expect(mapDesc()).toContain("Highlighted: Farmgate.");
  expect(mapDesc()).not.toContain("Highlighted: Uttara North");
  expect(mapDesc()).not.toContain("Your position is shown.");
  // One ticket and no location result.
  expect(document.querySelectorAll(".ticket")).toHaveLength(1);
  expect(document.querySelectorAll(".result")).toHaveLength(0);
  expect(sheet()).toContain("peek");
});

test("METRO-113 order B: a location fix after a pick replaces it (one heading, highlight and pin, focus)", async () => {
  geolocation(20);
  render(<Harness />);
  pick("farm");
  expect(resultHeadings()).toEqual(["Farmgate"]);
  fireEvent.click(locate());
  const heading = await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  expect(resultHeadings()).toEqual(["Uttara North"]);
  expect(document.activeElement).toBe(heading);
  await flush();
  expect(mapDesc()).toContain("Highlighted: Uttara North.");
  expect(mapDesc()).not.toContain("Farmgate");
  expect(mapDesc()).toContain("Your position is shown.");
  expect(document.querySelectorAll(".ticket")).toHaveLength(0);
  expect(document.querySelectorAll(".result")).toHaveLength(1);
});

test("METRO-113 picking the same station again after a fix brings its result back and moves focus", async () => {
  geolocation(20);
  render(<Harness />);
  pick("uttara");
  fireEvent.click(locate());
  await screen.findByText(/in a straight line\.$/u);
  pick("uttara");
  expect(document.querySelectorAll(".result")).toHaveLength(0);
  expect(document.activeElement).toBe(
    screen.getByRole("heading", { level: 2, name: "Uttara North" }),
  );
});

test("METRO-113 a rough fix shows no station, no pin and no highlight, and clears a location result", async () => {
  geolocation(20);
  render(<Harness />);
  fireEvent.click(locate());
  await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  geolocation(25_000);
  fireEvent.click(locate());
  await screen.findByRole("group", { name: /found your position only roughly/u });
  await flush();
  expect(resultHeadings()).toEqual([]);
  expect(mapDesc()).not.toContain("Highlighted");
  expect(mapDesc()).not.toContain("Your position is shown.");
  expect(sheet()).toContain("peek");
});

test("METRO-113 a rough fix leaves a picked station as the current result", async () => {
  geolocation(25_000);
  render(<Harness />);
  pick("farm");
  fireEvent.click(locate());
  await screen.findByRole("group", { name: /found your position only roughly/u });
  await flush();
  expect(resultHeadings()).toEqual(["Farmgate"]);
  expect(mapDesc()).toContain("Highlighted: Farmgate.");
  expect(mapDesc()).not.toContain("Your position is shown.");
});

test("planning#355 the page order is the search field, Use my location, then the directions card and the result", async () => {
  geolocation(20);
  render(<Harness Maps={ReadyMaps} />);
  expect(follows(combo(), locate())).toBe(true);
  // The field draws no locate twin: one control for the action.
  expect(document.querySelector("button.search__locate")).toBeNull();
  fireEvent.click(locate());
  const result = await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  const card = screen.getByRole("region", { name: "Directions" });
  expect(follows(card, result)).toBe(true);
  // The directions card replaces the search: one field, and it comes back to change the start.
  expect(screen.queryAllByRole("combobox", { name: "Search a place or station" })).toHaveLength(0);
  expect(screen.getAllByRole("combobox")).toHaveLength(1);
  expect(screen.queryByText("Or pick a station")).toBeNull();
  expect(document.querySelector("gmp-place-autocomplete, .place-slot")).toBeNull();
});

test("METRO-113 a fix sends no request of any kind and logs nothing", async () => {
  geolocation(20);
  const fetchSpy = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchSpy);
  const logs = (["error", "warn", "log", "info", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
  render(<Harness />);
  fireEvent.click(locate());
  await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  expect(fetchSpy).not.toHaveBeenCalled();
  for (const spy of logs) expect(spy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("METRO-113 a station picked while locating cancels it: the late fix neither replaces the pick, nor takes focus, nor moves the sheet", async () => {
  const successes: PositionCallback[] = [];
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        successes.push(success);
      },
    },
  });
  render(<Harness initialSnap="peek" />);
  fireEvent.click(locate());
  expect(sheet()).toContain("peek");
  expect(locatingStatus().textContent).toContain("Finding your position");
  pick("farm");
  await flush();
  expect(locatingStatus().textContent).toBe("");
  const farmgate = screen.getByRole("heading", { level: 2, name: "Farmgate" });
  expect(document.activeElement).toBe(farmgate);
  // The user drops the sheet to peek, then the old fix arrives.
  fireEvent.click(screen.getByRole("button", { name: "Show on map" }));
  expect(sheet()).toContain("peek");
  await act(async () => {
    successes[0]?.(fakePosition(23.87, 90.367, 20));
    await Promise.resolve();
  });
  await flush();
  expect(resultHeadings()).toEqual(["Farmgate"]);
  expect(mapDesc()).toContain("Highlighted: Farmgate.");
  expect(mapDesc()).not.toContain("Your position is shown.");
  expect(document.querySelectorAll(".result")).toHaveLength(0);
  expect(sheet()).toContain("peek");
  expect(document.activeElement).not.toBe(
    screen.queryByRole("heading", { level: 2, name: "Uttara North" }),
  );
});

test("METRO-113 a station pick clears a stale notice on the screen", async () => {
  geolocation(25_000);
  render(<Harness />);
  fireEvent.click(locate());
  await screen.findByRole("group", { name: /found your position only roughly/u });
  pick("farm");
  await flush();
  // The location notice is gone (the small place-search notice is a different one: no key in tests).
  expect(document.querySelector(".notice:not([data-size])")).toBeNull();
  expect(resultHeadings()).toEqual(["Farmgate"]);
});

test("METRO-113 unmounting the screen during a locating leaves the shell alone when the fix arrives", async () => {
  const successes: PositionCallback[] = [];
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      getCurrentPosition: (success: PositionCallback) => {
        successes.push(success);
      },
    },
  });
  const view = render(<Harness initialSnap="peek" />);
  fireEvent.click(locate());
  view.rerender(<Harness initialSnap="peek" mounted={false} />);
  await act(async () => {
    successes[0]?.(fakePosition(23.87, 90.367, 20));
    await Promise.resolve();
  });
  expect(assertNoUnexpectedConsoleError).not.toThrow();
  expect(sheet()).toContain("peek");
  expect(screen.queryByRole("heading", { level: 2, name: "Uttara North" })).toBeNull();
});

test("planning#355 at rest no sheet is drawn, and typing opens none: the list opens in the top card", () => {
  render(<Harness Maps={ReadyMaps} initialSnap="half" />);
  const app = must(document.querySelector(".app"));
  expect(app.getAttribute("data-sheet")).toBe("none");
  expect(screen.queryByRole("button", { name: /^Resize panel\./u })).toBeNull();
  act(() => combo().focus());
  fireEvent.change(combo(), { target: { value: "mot" } });
  expect(app.getAttribute("data-sheet")).toBe("none");
  expect(app.getAttribute("data-snap")).toBe("half");
  // A pick is content: the sheet appears, peeking.
  fireEvent.keyDown(combo(), { key: "Enter" });
  expect(app.getAttribute("data-sheet")).toBeNull();
  expect(sheet()).toContain("peek");
});

test("planning#355 picking a station settles the sheet at peek from a full one, and picking is by name or alias", () => {
  render(<Harness initialSnap="full" />);
  pick("agaragaon");
  expect(sheet()).toContain("peek");
  expect(screen.getByRole("heading", { level: 2, name: "Agargaon" })).toBeTruthy();
});

/** A provider whose place search lists one place in the open Atlantic, far outside the Dhaka area (synthetic). */
function OffshoreMaps({ children }: { readonly children: ReactNode }) {
  return (
    <MapsContext
      value={{
        status: "ready",
        routes: null,
        places: {
          suggest: () =>
            Promise.resolve([{ id: "offshore", name: "Offshore Area", detail: "", range: null }]),
          choose: () => Promise.resolve({ lat: 0, lng: -30 }),
          abandon: noop,
        },
        load: noop,
      }}
    >
      {children}
    </MapsContext>
  );
}

test("planning#336 a place outside Dhaka replaces a picked station: no result, no highlight, only the notice", async () => {
  render(<Harness Maps={OffshoreMaps} />);
  pick("farm");
  expect(resultHeadings()).toEqual(["Farmgate"]);
  fireEvent.change(combo(), { target: { value: "Offshore" } });
  fireEvent.click(await screen.findByRole("option", { name: /Offshore Area/u }));
  await screen.findByRole("group", { name: /outside Dhaka/u });
  await flush();
  expect(resultHeadings()).toEqual([]);
  expect(document.querySelectorAll(".ticket")).toHaveLength(0);
  expect(mapDesc()).not.toContain("Highlighted");
  expect(mapDesc()).not.toContain("Your position is shown.");
});

test("planning#336 a device fix outside Dhaka leaves a picked station as the current result, like a rough fix", async () => {
  geolocation(20, 0, -30);
  render(<Harness />);
  pick("farm");
  fireEvent.click(locate());
  await screen.findByRole("group", { name: /outside Dhaka/u });
  await flush();
  expect(resultHeadings()).toEqual(["Farmgate"]);
  expect(mapDesc()).toContain("Highlighted: Farmgate.");
  expect(mapDesc()).not.toContain("Your position is shown.");
});

const clearSearch = (): void => {
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
};

test("planning#348 M3 Clear search drops a picked station and its highlight, and focus returns to the field", async () => {
  render(<Harness />);
  pick("farm");
  expect(resultHeadings()).toEqual(["Farmgate"]);
  clearSearch();
  await flush();
  expect(resultHeadings()).toEqual([]);
  expect(document.querySelectorAll(".ticket")).toHaveLength(0);
  expect(mapDesc()).not.toContain("Highlighted");
  expect(document.activeElement).toBe(combo());
});

test("planning#348 M3 Clear search drops a location result, its pin and its highlight", async () => {
  geolocation(20);
  render(<Harness />);
  fireEvent.click(locate());
  await screen.findByRole("heading", { level: 2, name: "Uttara North" });
  fireEvent.change(combo(), { target: { value: "zzz" } });
  clearSearch();
  await flush();
  expect(resultHeadings()).toEqual([]);
  expect(document.querySelectorAll(".result")).toHaveLength(0);
  expect(mapDesc()).not.toContain("Highlighted");
  expect(mapDesc()).not.toContain("Your position is shown.");
  expect(document.activeElement).toBe(combo());
});

test("planning#348 M3 Clear search drops the out-of-area notice of a place", async () => {
  render(<Harness Maps={OffshoreMaps} />);
  fireEvent.change(combo(), { target: { value: "Offshore" } });
  fireEvent.click(await screen.findByRole("option", { name: /Offshore Area/u }));
  await screen.findByRole("group", { name: /outside Dhaka/u });
  clearSearch();
  await flush();
  expect(screen.queryByRole("group", { name: /outside Dhaka/u })).toBeNull();
  expect(document.activeElement).toBe(combo());
});

/**
 * A provider whose place search lists one place inside the Dhaka area and whose walking route answers with `walk`
 * (planning#345). The place and path are synthetic points, never a real address or street.
 */
function placeMaps(walk: () => Promise<WalkingRoute>) {
  return function PlaceMaps({ children }: { readonly children: ReactNode }) {
    return (
      <MapsContext
        value={{
          status: "ready",
          routes: { walk, drive: walk },
          places: {
            suggest: () =>
              Promise.resolve([
                { id: "synthetic", name: "Synthetic Area", detail: "", range: null },
              ]),
            choose: () => Promise.resolve(SYNTHETIC_PLACE),
            abandon: noop,
          },
          load: noop,
        }}
      >
        {children}
      </MapsContext>
    );
  };
}
const SYNTHETIC_PLACE = { lat: 23.8, lng: 90.4 };

async function choosePlace(): Promise<void> {
  fireEvent.change(combo(), { target: { value: "Synthetic" } });
  const option = await screen.findByRole("option", { name: /Synthetic Area/u });
  // The place's location and the route answer in promises: let them settle inside act.
  await act(async () => {
    fireEvent.click(option);
  });
}

test("planning#345 a chosen place draws the walk to its nearest station and marks both ends; a pick clears it", async () => {
  const walk = vi.fn<() => Promise<WalkingRoute>>(() =>
    Promise.resolve({
      distance: walkingDistanceMeters(1200),
      durationSeconds: 900,
      path: [SYNTHETIC_PLACE, { lat: 23.81, lng: 90.41 }],
    }),
  );
  render(<Harness Maps={placeMaps(walk)} />);
  await choosePlace();
  await screen.findByText("15 min", { selector: ".dir-summary__time" });
  await flush();
  expect(mapDesc()).toContain("The place you chose is shown.");
  expect(mapDesc()).toContain("A dashed walking path is drawn.");
  expect(mapDesc()).not.toContain("Your position is shown.");
  expect(document.querySelectorAll(".map__walk")).toHaveLength(1);
  expect(walk).toHaveBeenCalledOnce();
  pick("farm");
  await flush();
  expect(mapDesc()).not.toContain("The place you chose is shown.");
  expect(document.querySelector(".map__walk")).toBeNull();
});

test("planning#345 a walking route that fails keeps its copy and marks both ends, with no path", async () => {
  render(<Harness Maps={placeMaps(() => Promise.reject(new Error("no route")))} />);
  await choosePlace();
  await screen.findByText(
    "The walking route is unavailable. The station and fare are still correct.",
  );
  await flush();
  expect(mapDesc()).toMatch(/Highlighted: [^.]+\./u);
  expect(mapDesc()).toContain("The place you chose is shown.");
  expect(document.querySelector(".map__walk")).toBeNull();
});

test("planning#355 Close drops a chosen place's directions, its walk and both of its marks; the whole line is back", async () => {
  const walk = vi.fn<() => Promise<WalkingRoute>>(() =>
    Promise.resolve({
      distance: walkingDistanceMeters(1200),
      durationSeconds: 900,
      path: [SYNTHETIC_PLACE, { lat: 23.81, lng: 90.41 }],
    }),
  );
  render(<Harness Maps={placeMaps(walk)} />);
  await choosePlace();
  await screen.findByText("15 min", { selector: ".dir-summary__time" });
  await flush();
  expect(document.querySelectorAll(".map__walk")).toHaveLength(1);
  // The directions view: only the route and its two ends, never the rest of the line.
  expect(mapDesc()).toContain("Only the route and its two ends are shown.");
  expect(document.querySelectorAll(".map__line")).toHaveLength(0);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Close directions" }));
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await flush();
  expect(resultHeadings()).toEqual([]);
  expect(mapDesc()).not.toContain("The place you chose is shown.");
  expect(mapDesc()).not.toContain("Highlighted");
  expect(mapDesc()).toContain("All 16 stations");
  expect(document.querySelector(".map__walk")).toBeNull();
  expect(document.activeElement).toBe(combo());
  expect(document.querySelector(".app")?.getAttribute("data-sheet")).toBe("none");
});

/** Lets one animation frame run, inside act. */
async function frame(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}

test("planning#355 the card watcher measures the card again when a Details opens or the suggestion list closes", async () => {
  stubMatchMedia((query) => query === "(max-width: 767.98px)");
  let height = 200;
  const rect = vi
    .spyOn(HTMLElement.prototype, "getBoundingClientRect")
    .mockImplementation(function measure(this: HTMLElement) {
      return this.classList.contains("top-card") ? new DOMRect(0, 0, 400, height) : new DOMRect();
    });
  try {
    render(<Harness />);
    const shell = document.querySelector<HTMLElement>(".app");
    const card = document.querySelector<HTMLElement>(".top-card");
    const list = card?.querySelector("[aria-expanded]");
    if (shell === null || card === null || !list)
      throw new Error("no shell, top card or search field");
    await frame();
    // Past the rest card's 7.75 rem (124 px at 16 px), so the phone's map layout takes the card's own height.
    expect(shell.style.getPropertyValue("--top-h")).toBe("200px");
    // An attribute outside the filter changes no measured height, even when the card has grown.
    height = 260;
    card.setAttribute("data-probe", "");
    await frame();
    expect(shell.style.getPropertyValue("--top-h")).toBe("200px");
    // A Details opening adds no node: its `open` attribute alone brings the new height.
    card.setAttribute("open", "");
    await frame();
    expect(shell.style.getPropertyValue("--top-h")).toBe("260px");
    // While the suggestion list is open the resting height is kept; its closing brings the new one.
    height = 300;
    list.setAttribute("aria-expanded", "true");
    await frame();
    expect(shell.style.getPropertyValue("--top-h")).toBe("260px");
    list.setAttribute("aria-expanded", "false");
    await frame();
    expect(shell.style.getPropertyValue("--top-h")).toBe("300px");
  } finally {
    rect.mockRestore();
    vi.unstubAllGlobals();
  }
});
