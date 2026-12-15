import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { navigate } from "./navigation";
import { defineRoute, stationParam } from "./routes";
import type { ParamValues, RouteTable, ScreenProps } from "./routes";
import { useMapOverlay } from "./shell/map/overlay";
import type { MapOverlay } from "./shell/map/overlay";

const tripParams = { from: stationParam };
/** A known station id, typed; throws on a typo, so a fixture never names a station the line lacks. */
const stationId = (raw: string): StationId => {
  if (!isKnownStationId(raw)) throw new Error(`not a station id: ${raw}`);
  return raw;
};
const HOME_OVERLAY: MapOverlay = {
  highlighted: [stationId("mirpur-11")],
  position: null,
  trip: null,
};

function Home() {
  const [typed, setTyped] = useState("");
  useMapOverlay(HOME_OVERLAY);
  return (
    <>
      <h1>Home screen</h1>
      <label>
        Note
        <input value={typed} onChange={(event) => setTyped(event.target.value)} />
      </label>
    </>
  );
}

function Trip({ params }: ScreenProps<ParamValues<typeof tripParams>>) {
  return (
    <>
      <h1>Trip screen</h1>
      <p>From: {params.from ?? "none"}</p>
    </>
  );
}

function Headless() {
  return <p>No heading here</p>;
}

const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "Home title",
    params: {},
    load: () => Promise.resolve({ default: Home }),
  }),
  defineRoute({
    path: "/trip",
    title: "Trip title",
    params: tripParams,
    load: () => Promise.resolve({ default: Trip }),
  }),
];

const go = async (to: string): Promise<void> => {
  await act(async () => {
    navigate(to);
  });
};
const status = (): string | null =>
  document.querySelector("output.route-status")?.textContent ?? null;
/** The shell map's description: it names the highlighted stations of the shown route. */
const mapDesc = (): string => document.querySelector(".line-map svg desc")?.textContent ?? "";

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
    // The route table module, which draws the screens (planning#207), loaded before any test resets the modules: a
    // reset before its first load would give this file's AppRoutes the reset graph's overlay context.
    async () => loadRouteTable(),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  document.title = "Page title";
});
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-169 AC1 navigate('/trip?from=<station id>') renders the route with a typed from", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip?from=mirpur-11");
  expect(await screen.findByText("From: mirpur-11")).toBeTruthy();
  expect(window.location.search).toBe("?from=mirpur-11");
});

test("METRO-169 AC1 an unknown param or a refused value is dropped from the URL and the screen gets none", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  for (const search of ["?from=mirpur-11&extra=1", "?from=Sample%20Town", "?to=pallabi"]) {
    await go(`/trip${search}`);
    expect(await screen.findByText("From: none"), search).toBeTruthy();
    expect(window.location.pathname + window.location.search, search).toBe("/trip");
  }
});

test("METRO-169 AC1 a deep link with a coordinate-shaped value is dropped from the URL in place", async () => {
  window.history.replaceState(null, "", "/trip?from=12.34%2C56.78");
  const length = window.history.length;
  render(<AppRoutes routes={table} />);
  expect(await screen.findByText("From: none")).toBeTruthy();
  expect(window.location.href).not.toMatch(/12\.34/u);
  expect(window.location.search).toBe("");
  expect(window.history.length).toBe(length);
});

test("METRO-169 AC2 the first load sets the route's title and moves no focus or announcement", async () => {
  window.history.replaceState(null, "", "/trip?from=pallabi");
  // A fresh page: the navigation count lives in the module, and other tests in this file navigate.
  vi.resetModules();
  const { AppRoutes: FirstLoad } = await import("./AppRoutes");
  render(<FirstLoad routes={table} />);
  const heading = await screen.findByRole("heading", { name: "Trip screen" });
  expect(document.title).toBe("Trip title");
  expect(document.activeElement).not.toBe(heading);
  expect(status()).toBe("");
});

test("METRO-169 AC2 after a navigation the title is the route's, focus is on its h1 and the status names it", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip");
  const trip = await screen.findByRole("heading", { name: "Trip screen" });
  expect(document.title).toBe("Trip title");
  expect(document.activeElement).toBe(trip);
  // Focusable by script, never a Tab stop.
  expect(trip.tabIndex).toBe(-1);
  expect(status()).toBe("Trip title");

  // Back to a kept screen: shown again, so it takes focus again.
  // Back: the browser changes the URL, then fires `popstate`.
  await act(async () => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const home = await screen.findByRole("heading", { name: "Home screen" });
  expect(document.title).toBe("Home title");
  expect(document.activeElement).toBe(home);
  expect(status()).toBe("Home title");
});

test("planning#195 a navigation's focus target in the arriving screen takes focus instead of its h1, once", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip");
  await screen.findByRole("heading", { name: "Trip screen" });
  await act(async () => {
    navigate("/", { focus: "input" });
  });
  expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Note" }));
  // A target the screen lacks falls back to the h1.
  await act(async () => {
    navigate("/trip", { focus: "input" });
  });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Trip screen" }));
  // Back never reuses the target of the navigation before it: Home's input is not focused.
  await act(async () => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Home screen" }));
});

test("METRO-169 AC3 a visited screen keeps its state and its map overlay comes back when it is shown again", async () => {
  render(<AppRoutes routes={table} />);
  const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Note" });
  await act(async () => {
    input.focus();
    // A controlled input: set the value the way the browser does, then tell React.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "kept");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await waitFor(() => expect(mapDesc()).toContain("Highlighted: Mirpur 11."));
  await go("/trip");
  await screen.findByRole("heading", { name: "Trip screen" });
  // Hidden, not unmounted; and its overlay is not drawn while another screen shows.
  expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
  expect(mapDesc()).not.toContain("Highlighted");
  await go("/");
  await screen.findByRole("heading", { name: "Home screen" });
  expect(mapDesc()).toContain("Highlighted: Mirpur 11.");
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Note" })).toBe(input);
  expect(input.value).toBe("kept");
});

test("METRO-169 a hidden screen keeps the query it was last shown with", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip?from=pallabi");
  await screen.findByText("From: pallabi");
  await go("/");
  await screen.findByRole("heading", { name: "Home screen" });
  // Hidden, it still renders the query it was last shown with, not the home screen's.
  expect(screen.getByText("From: pallabi")).toBeTruthy();
  // Shown again, the URL decides.
  await go("/trip");
  expect(await screen.findByText("From: none")).toBeTruthy();
});

test("METRO-169 a routed screen with no h1 fails visibly on arrival", async () => {
  allowConsoleError("Error: A routed screen has no h1");
  const headless: RouteTable = [
    ...table,
    defineRoute({
      path: "/headless",
      title: "Headless",
      params: {},
      load: () => Promise.resolve({ default: Headless }),
    }),
  ];
  render(
    <ErrorBoundary>
      <AppRoutes routes={headless} />
    </ErrorBoundary>,
  );
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/headless");
  expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong");
});
