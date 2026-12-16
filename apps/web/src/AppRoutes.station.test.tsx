import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes, loadRouteTable } from "./AppRoutes";

/**
 * planning#194: Station detail in the app's own route table, wired by `AppRoutes`: its one station id (ADR-0028), its
 * title, no tab, the hand-over to Route and fare both ways, and its station on the shell's one map (ADR-0030).
 */
// Loads the lazy chunks the tests render, the route table included (planning#253), with a hook timeout sized for a
// cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    async () => loadRouteTable(),
    () => import("./features/station/StationScreen"),
    () => import("./features/fare/FareScreen"),
    () => import("./features/nearby/Nearby"),
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
});
afterEach(async () => {
  await settleImports();
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const stationHeading = (name: string) => screen.findByRole("heading", { level: 1, name });
const fareHeading = () => screen.findByRole("heading", { level: 1, name: "Route and fare" });
const mapDesc = (): string => document.querySelector(".line-map svg desc")?.textContent ?? "";
const url = (): string => window.location.pathname + window.location.search;
const goTo = async (path: string): Promise<void> => {
  await act(async () => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

test("planning#194 AC1 planning#300 an arrival at /station titles the page with the station's name, focuses the station's h1 and highlights it", async () => {
  render(<AppRoutes />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  await goTo("/station/farmgate");
  const heading = await stationHeading("Farmgate");
  expect(document.title).toBe("Farmgate station");
  expect(document.activeElement).toBe(heading);
  await screen.findByRole("region", { name: "Line map" });
  expect(mapDesc()).toContain("Highlighted: Farmgate.");
});

test.each([
  ["no station", "/station"],
  ["an unknown station", "/station?station=not-a-station"],
  ["a repeated parameter", "/station?station=pallabi&station=farmgate"],
  ["a position-like value", "/station?station=23.8,90.4"],
  ["a parameter the route does not take", "/station?from=farmgate"],
  ["planning#305 an unknown station's page", "/station/not-a-station"],
  ["planning#305 a position-like page", "/station/23.8,90.4"],
  ["planning#305 an encoded position-like page", "/station/23%2E8%2C90%2E4"],
  [
    "planning#305 a station's page with its id in the query too",
    "/station/farmgate?station=pallabi",
  ],
  [
    "planning#305 a station's page with a query the route does not take",
    "/station/farmgate?from=pallabi",
  ],
])(
  "planning#194 AC6 %s shows the empty state, nothing throws and the URL is /station",
  async (_name, path) => {
    window.history.replaceState(null, "", path);
    render(<AppRoutes />);
    await stationHeading("Station");
    expect(url()).toBe("/station");
    expect(screen.getByText("Choose a station on the line")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Nearby" }).getAttribute("href")).toBe("/");
  },
);

test("planning#305 an old link, /station?station=<id>, becomes the station's own page in place, with no new history entry", async () => {
  window.history.replaceState(null, "", "/station?station=farmgate");
  const entries = window.history.length;
  render(<AppRoutes />);
  await stationHeading("Farmgate");
  await vi.waitFor(() => {
    expect(url()).toBe("/station/farmgate");
  });
  expect(window.history.length).toBe(entries);
  expect(document.title).toBe("Farmgate station");
});

test("planning#304 a Back or Forward to an old query link of the station already shown also becomes its page", async () => {
  window.history.replaceState(null, "", "/station/farmgate");
  render(<AppRoutes />);
  await stationHeading("Farmgate");
  // The same station by its old query link, as a Back or Forward to an entry made before planning#305 brings it.
  await goTo("/station?station=farmgate");
  await vi.waitFor(() => {
    expect(url()).toBe("/station/farmgate");
  });
});

test("planning#194 AC7 Station detail is no tab: the section nav has no link to it and marks no tab current", async () => {
  window.history.replaceState(null, "", "/station/farmgate");
  render(<AppRoutes />);
  await stationHeading("Farmgate");
  const nav = await screen.findByRole("navigation", { name: "Sections" });
  const tabs = within(nav).getAllByRole("link");
  expect(tabs.map((tab) => tab.textContent)).toEqual(["Nearby", "Fare", "Line", "Settings"]);
  expect(tabs.some((tab) => tab.getAttribute("href")?.startsWith("/station") === true)).toBe(false);
  expect(tabs.filter((tab) => tab.hasAttribute("aria-current"))).toEqual([]);
});

test("planning#194 AC3 AC8 a trip name opens its Station detail; Set as origin hands it back with the other end kept", async () => {
  window.history.replaceState(null, "", "/fare?from=pallabi&to=farmgate");
  render(<AppRoutes />);
  await fareHeading();
  const trip = screen.getByRole("region", { name: "Stations on this trip" });
  fireEvent.click(within(trip).getByRole("link", { name: "Farmgate" }));
  await stationHeading("Farmgate");
  expect(url()).toBe("/station/farmgate");
  // Another station, then Set as origin: From is that station and To stays Farmgate.
  await goTo("/station/motijheel");
  await stationHeading("Motijheel");
  fireEvent.click(screen.getByRole("button", { name: "Set as origin" }));
  await fareHeading();
  expect(screen.getByRole("button", { name: "From: Motijheel" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "To: Farmgate" })).toBeTruthy();
  expect(url()).toBe("/fare/motijheel/farmgate");
});
