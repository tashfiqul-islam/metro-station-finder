import type { Station } from "@metro/core";

import { matchStations } from "../../stations/match";
import type { StationMatch } from "../../stations/match";

/** The palette's fixed actions, in the order it lists them (planning#195). */
export type PaletteAction = "locate" | "fare" | "line" | "settings" | "theme";

/** Each action's route; the theme action needs none. An action is offered only while its route is in the table. */
const ACTIONS: readonly (readonly [PaletteAction, string | null])[] = [
  ["locate", "/"],
  ["fare", "/fare"],
  ["line", "/line"],
  ["settings", "/settings"],
  ["theme", null],
];

/** Station detail's route: stations are offered only while it is in the table. */
const STATION_PATH = "/station";

export interface PaletteInput {
  readonly query: string;
  /** Whether the route table has a path (`isRoutePath` in the app). */
  readonly hasRoute: (path: string) => boolean;
  /** Each action's label as shown; the theme label already names the appearance it switches to. */
  readonly label: (action: PaletteAction) => string;
  readonly stations: readonly Station[];
}

export interface PaletteResults {
  readonly actions: readonly PaletteAction[];
  readonly stations: readonly StationMatch[];
}

/**
 * What the palette lists for the typed text: the actions whose route is in the table and whose label contains the
 * text (case-insensitive, surrounding spaces ignored), then the stations `matchStations` finds, in line order. Empty
 * text lists every offered action and every station.
 */
export function paletteResults({ query, hasRoute, label, stations }: PaletteInput): PaletteResults {
  const needle = query.trim().toLowerCase();
  return {
    actions: ACTIONS.filter(
      ([action, path]) =>
        (path === null || hasRoute(path)) && label(action).toLowerCase().includes(needle),
    ).map(([action]) => action),
    stations: hasRoute(STATION_PATH) ? matchStations(stations, query) : [],
  };
}

/** The appearance the theme action switches to: the opposite of the one shown. */
export const themeTarget = (dark: boolean): "dark" | "light" => (dark ? "light" : "dark");

/** The Station detail URL for a station: its public id only (ADR-0028). */
export const stationPath = (station: Station): string =>
  `${STATION_PATH}?${new URLSearchParams({ station: station.id }).toString()}`;
