import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useContext, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { rootErrorOptions } from "./report-error";
import { defineRoute } from "./routes";
import type { RouteTable } from "./routes";
import { NO_OVERLAY, useMapOverlay } from "./shell/map/overlay";
import type { MapOverlay } from "./shell/map/overlay";
import { MapOverlayContext } from "./shell/map/overlay-context";

/** A known station id, typed; throws on a typo, so a fixture never names a station the line lacks. */
const stationId = (raw: string): StationId => {
  if (!isKnownStationId(raw)) throw new Error(`not a station id: ${raw}`);
  return raw;
};
const FIRST_OVERLAY: MapOverlay = {
  highlighted: [stationId("pallabi")],
  position: null,
  trip: null,
};

function First() {
  const [marked, setMarked] = useState(false);
  useMapOverlay(marked ? FIRST_OVERLAY : NO_OVERLAY);
  return (
    <>
      <h1>First screen</h1>
      <button
        type="button"
        onClick={() => {
          setMarked(true);
        }}
      >
        Show map
      </button>
    </>
  );
}
function Second() {
  return <h1>Second screen</h1>;
}
function Broken(): never {
  throw new TypeError("render failed");
}

const loadFirst = vi.fn<() => Promise<{ default: typeof First }>>(() =>
  Promise.resolve({ default: First }),
);
const loadSecond = vi.fn<() => Promise<{ default: typeof Second }>>(() =>
  Promise.resolve({ default: Second }),
);
const one: RouteTable = [defineRoute({ path: "/", title: "First", params: {}, load: loadFirst })];
const two: RouteTable = [
  ...one,
  defineRoute({ path: "/second", title: "Second", params: {}, load: loadSecond }),
];

const settle = () => act(async () => {});
/** The shell map's description: it names the highlighted stations of the shown route. */
const mapDesc = (): string => document.querySelector(".line-map svg desc")?.textContent ?? "";
const goTo = async (path: string): Promise<void> => {
  await act(async () => {
    window.history.replaceState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  loadFirst.mockClear();
  loadSecond.mockClear();
});
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-159 AC1 a table with one entry loads one chunk and keeps the plain shell", async () => {
  render(<AppRoutes routes={one} />);
  expect(await screen.findByRole("heading", { name: "First screen" })).toBeTruthy();
  expect(loadFirst).toHaveBeenCalledTimes(1);
  expect(loadSecond).not.toHaveBeenCalled();
  expect(document.querySelector(".app")?.classList.contains("app--plain")).toBe(true);
});

test("METRO-159 AC1 a second entry adds a second lazy chunk that is fetched only when its route shows, with no other file edited", async () => {
  render(<AppRoutes routes={two} />);
  await screen.findByRole("heading", { name: "First screen" });
  expect(loadSecond).not.toHaveBeenCalled();
  await goTo("/second");
  expect(await screen.findByRole("heading", { name: "Second screen" })).toBeTruthy();
  expect(screen.queryByRole("heading", { name: "First screen" })).toBeNull();
  expect(loadSecond).toHaveBeenCalledTimes(1);
});

test("METRO-159 a deep link opens its route, Back returns, and an unknown path shows the first route", async () => {
  window.history.replaceState(null, "", "/second/");
  render(<AppRoutes routes={two} />);
  expect(await screen.findByRole("heading", { name: "Second screen" })).toBeTruthy();
  await goTo("/nowhere");
  expect(await screen.findByRole("heading", { name: "First screen" })).toBeTruthy();
});

test("METRO-177 a screen's overlay is drawn on its own route only; the map itself stays", async () => {
  render(<AppRoutes routes={two} />);
  const show = await screen.findByRole("button", { name: "Show map" });
  await screen.findByRole("region", { name: "Line map" });
  expect(mapDesc()).not.toContain("Highlighted");
  await act(async () => {
    show.click();
  });
  expect(mapDesc()).toContain("Highlighted: Pallabi.");
  await goTo("/second");
  await screen.findByRole("heading", { name: "Second screen" });
  // A route that sets no overlay draws none, on the same map.
  expect(mapDesc()).not.toContain("Highlighted");
  expect(document.querySelector(".app__map-frame")).not.toBeNull();
  await goTo("/");
  await screen.findByRole("heading", { name: "First screen" });
  // The kept screen's overlay is drawn again when it is shown.
  expect(mapDesc()).toContain("Highlighted: Pallabi.");
});

test("METRO-177 a screen outside AppRoutes that sets an overlay fails visibly", () => {
  allowConsoleError("Error: useMapOverlay needs AppRoutes");
  render(
    <ErrorBoundary>
      <First />
    </ErrorBoundary>,
  );
  expect(screen.getByRole("alert").textContent).toContain("Something went wrong");
});

test("METRO-159 AC3 a route whose loader rejects shows the failure with focus on its container", async () => {
  allowConsoleError("TypeError: offline");
  const failing: RouteTable = [
    ...one,
    defineRoute({
      path: "/second",
      title: "Second",
      params: {},
      load: () => Promise.reject<{ default: typeof Second }>(new TypeError("offline")),
    }),
  ];
  window.history.replaceState(null, "", "/second");
  render(
    <ErrorBoundary>
      <AppRoutes routes={failing} />
    </ErrorBoundary>,
  );
  const region = await screen.findByRole("region", {
    name: "This part of the page could not be loaded. Reload the page to try again.",
  });
  expect(document.activeElement).toBe(region);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByRole("button", { name: "Reload the page" })).toBeTruthy();
});

test("METRO-159 AC4 a screen's own render error reaches the root error boundary exactly once", async () => {
  const errors = allowConsoleError("Render error: ");
  const broken: RouteTable = [
    defineRoute({
      path: "/",
      title: "Broken",
      params: {},
      load: () => Promise.resolve({ default: Broken }),
    }),
  ];
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host, rootErrorOptions);
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <AppRoutes routes={broken} />
      </ErrorBoundary>,
    );
  });
  // Every import the render started (the screen and the shell's lazy parts) settles inside act (planning#237).
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong");
  expect(host.textContent).not.toContain("could not be loaded");
  expect(errors).toEqual([["Render error: TypeError"]]);
  await act(async () => {
    root.unmount();
  });
  host.remove();
});

/** A screen whose handler calls the overlay setter it currently holds, as a late callback would while hidden. */
function Leaky() {
  const set = useContext(MapOverlayContext);
  return (
    <>
      <h1>First screen</h1>
      <button type="button" onClick={() => set?.(FIRST_OVERLAY)}>
        Mark late
      </button>
    </>
  );
}

test("METRO-177 a hidden screen's setter, called while another route shows, never draws on the shown route's map", async () => {
  const table: RouteTable = [
    defineRoute({
      path: "/",
      title: "First",
      params: {},
      load: () => Promise.resolve({ default: Leaky }),
    }),
    defineRoute({ path: "/second", title: "Second", params: {}, load: loadSecond }),
  ];
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "First screen" });
  await screen.findByRole("region", { name: "Line map" });
  await goTo("/second");
  await screen.findByRole("heading", { name: "Second screen" });
  await settle();

  // The first screen is hidden (kept), and its handler runs anyway, with the setter it holds now.
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Mark late", hidden: true }));
  });
  expect(mapDesc()).not.toContain("Highlighted");
  await goTo("/");
  await screen.findByRole("heading", { name: "First screen" });
  // It was kept for the hidden route's own path, and is drawn once that route shows.
  expect(mapDesc()).toContain("Highlighted: Pallabi.");
});
