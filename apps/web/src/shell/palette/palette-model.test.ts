import { baselineDataset } from "@metro/core";
import { expect, test } from "vitest";

import { paletteResults, stationPath, themeTarget } from "./palette-model";
import type { PaletteAction, PaletteInput } from "./palette-model";

const stations = baselineDataset.stations;
const LABELS: Record<PaletteAction, string> = {
  locate: "Use my location",
  fare: "Route and fare",
  line: "Line",
  settings: "Settings",
  theme: "Switch to dark theme",
};
const EVERY_ROUTE = new Set(["/", "/fare", "/line", "/settings", "/station"]);

const results = (query: string, routes: ReadonlySet<string> = EVERY_ROUTE) => {
  const input: PaletteInput = {
    query,
    hasRoute: (path) => routes.has(path),
    label: (action) => LABELS[action],
    stations,
  };
  const found = paletteResults(input);
  return { actions: found.actions, stations: found.stations.map(({ station }) => station.name) };
};

test("planning#195 AC2 empty text lists every action, then all 16 stations in line order", () => {
  const found = results("");
  expect(found.actions).toEqual(["locate", "fare", "line", "settings", "theme"]);
  expect(found.stations).toEqual(stations.map((station) => station.name));
  expect(found.stations).toHaveLength(16);
});

test("planning#195 an action is offered only while its route is in the table; the theme action always", () => {
  expect(results("", new Set(["/", "/station"])).actions).toEqual(["locate", "theme"]);
  expect(results("", new Set()).actions).toEqual(["theme"]);
});

test("planning#195 stations are offered only while Station detail is in the table", () => {
  expect(results("", new Set(["/"])).stations).toEqual([]);
  expect(results("farm", new Set(["/"])).stations).toEqual([]);
});

test("planning#195 AC3 the text filters actions by label, case-insensitive, and stations by matchStations", () => {
  expect(results("theme")).toEqual({ actions: ["theme"], stations: [] });
  expect(results("  THEME ")).toEqual({ actions: ["theme"], stations: [] });
  expect(results("farm")).toEqual({ actions: [], stations: ["Farmgate"] });
  expect(results("Sadarghat")).toEqual({ actions: [], stations: [] });
  // "line" is a label and part of no station name.
  expect(results("line").actions).toEqual(["line"]);
});

test("planning#195 the theme action switches to the appearance not shown", () => {
  expect(themeTarget(false)).toBe("dark");
  expect(themeTarget(true)).toBe("light");
});

test("planning#195 a station's Station detail URL holds its id only", () => {
  const [first] = stations;
  if (first === undefined) throw new Error("no stations");
  expect(stationPath(first)).toBe(`/station?station=${first.id}`);
});
