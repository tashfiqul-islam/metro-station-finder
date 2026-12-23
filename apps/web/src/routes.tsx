import { isKnownStationId, isStationId } from "@metro/core";
import type { StationId } from "@metro/core";

import type { IconShapes } from "./icons/Icon";
import { line } from "./icons/shapes/line";
import { locate } from "./icons/shapes/locate";
import { settings } from "./icons/shapes/settings";
import { ticket } from "./icons/shapes/ticket";
import type { FeatureLoader } from "./lazy-feature";
import { startLazyHooks } from "./lazy-hooks";
import { looksLikePosition } from "./privacy";
import { sheetsApplied } from "./route-screens";
import type { RouteProps } from "./route-screens";
import type { ShellLayout } from "./shell/AppShell";

/** Reads one query value: the typed value, or null when the text is not one. */
type Param<T> = (raw: string) => T | null;

type ParamSpec = Readonly<Record<string, Param<unknown>>>;

/** The typed values of a route's query: each one optional, as a URL may leave it out. */
export type ParamValues<S extends ParamSpec> = {
  readonly [K in keyof S]?: S[K] extends Param<infer T> ? T : never;
};

/** A station on the line, by its public id. The one kind of place the URL may name (ADR-0028). */
export const stationParam: Param<StationId> = (raw) => (isKnownStationId(raw) ? raw : null);

/**
 * A trip end (planning#303, parity R6) or Station detail's station (planning#335): a station id, or "unknown" for an
 * id-shaped slug the line lacks, so the screen says the link named a station the line lacks (and Route and fare keeps
 * the other end). Any other text is refused, as `stationParam` does, and so
 * is a slug with no letter (planning#304): it names no station and could carry a number `looksLikePosition` misses.
 */
export const stationEndParam: Param<StationId | "unknown"> = (raw) =>
  isKnownStationId(raw) ? raw : isStationId(raw) && /[a-z]/u.test(raw) ? "unknown" : null;

/**
 * What a routed screen receives. A screen shows data on the shell's map with `useMapOverlay` (`shell/map/overlay.ts`,
 * planning#177), not through a prop.
 */
export interface ScreenProps<V extends object = Readonly<Record<string, never>>> {
  /** The route's typed query values; none when the URL had none or was refused. */
  readonly params: V;
}

/**
 * One routed screen (METRO-159, METRO-169): its path, its document title, the query strings it takes and the lazy
 * loader of its chunk. Adding a screen is one `defineRoute` entry in `routes`: `AppRoutes` makes a lazy chunk of
 * the loader, fetched when the route first shows, keeps the screen alive once visited, sets the title and moves
 * focus to the screen's `h1` on arrival. A route with `nav` is a tab of the section nav, which is drawn once two
 * routes have one (planning#160); a route without it (Station detail) is no tab.
 */
export interface AppRoute {
  /** Pathname, with a leading slash and no trailing one (the root is `/`). */
  readonly path: string;
  readonly title: string;
  /** The route's tab; left out, the route is not in the section nav. */
  readonly nav?: RouteNav;
  /** Whether this route takes the query string; a refused one is dropped from the URL. */
  readonly accepts: (search: string) => boolean;
  /**
   * True when this screen loads the Google base map, as soon as the map layer opens on it (ADR-0009, owner decision
   * 2026-12-23, planning#353). Left out, it never does: the Fare page must never load Google.
   */
  readonly mapLoadsGoogle?: true;
  /**
   * How the shell draws the screen (`AppShell` `layout`, ADR-0028): `"map"` (planning#355) floats the screen's own top
   * card over the map, with a sheet only while it has content; `"page"` (planning#356) is a full-width reading page.
   * Left out, the screen sits in the panel over the map.
   */
  readonly layout?: ShellLayout;
  readonly load: FeatureLoader<RouteProps>;
}

/** A route's tab: its short label (Route and fare is "Fare") and its icon. */
interface RouteNav {
  readonly label: string;
  readonly icon: IconShapes;
}

/** The route table: at least one entry; the first is the home screen and the fallback for an unknown path. */
export type RouteTable = readonly [AppRoute, ...AppRoute[]];

/**
 * The typed values of a query string, or null when it names a parameter the route does not take, repeats one,
 * holds a value its parameter refuses, or holds anything that looks like a position (ADR-0009).
 */
export function parseSearch<S extends ParamSpec>(spec: S, search: string): ParamValues<S> | null {
  const values: Record<string, unknown> = {};
  for (const [name, raw] of new URLSearchParams(search)) {
    const param = Object.hasOwn(spec, name) ? spec[name] : undefined;
    if (param === undefined || Object.hasOwn(values, name) || looksLikePosition(raw)) return null;
    const value = param(raw);
    if (value === null) return null;
    values[name] = value;
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each key was found in `spec` and each value came from that key's own parser
  return values as ParamValues<S>;
}

interface RouteSpec<S extends ParamSpec> {
  readonly path: string;
  readonly title: string;
  readonly nav?: RouteNav;
  /** The query parameters the screen takes, by name. */
  readonly params: S;
  readonly mapLoadsGoogle?: true;
  readonly layout?: ShellLayout;
  readonly load: FeatureLoader<ScreenProps<ParamValues<S>>>;
}

/** A route whose screen gets its query typed by `params`; the table itself holds every route alike. */
export function defineRoute<S extends ParamSpec>({
  params,
  load,
  ...route
}: RouteSpec<S>): AppRoute {
  return {
    // The path, title, tab and map flag as given (an absent one stays absent).
    ...route,
    accepts: (search) => parseSearch(params, search) !== null,
    load: async () => {
      const { default: Screen } = await load();
      // Neither path that draws a screen (the first one, the lazy boundary) commits it before its CSS applies.
      await sheetsApplied();
      return {
        default: ({ search }: RouteProps) => <Screen params={parseSearch(params, search) ?? {}} />,
      };
    },
  };
}

startLazyHooks(); // planning#268: with the route table, before the deferred shell parts load

/**
 * Nearby is the app at every path the table lacks (only under station/ and fare/ since planning#324; elsewhere such a
 * path is the 404 page). One lazy boundary loads
 * the whole screen: the nearest-station page and the station picker (METRO-112, ADR-0022). Route and fare takes a
 * From and a To station id (planning#190). Line lists the line's stations and takes no query (planning#192). Station
 * detail takes one station id and is no tab (planning#194). The Maps provider and the map layer are the shell's
 * (planning#177, ADR-0030).
 */
export const routes: RouteTable = [
  defineRoute({
    path: "/",
    title: "Nearest Metro station",
    nav: { label: "Nearby", icon: locate },
    params: {},
    mapLoadsGoogle: true,
    layout: "map",
    load: () => import("./features/nearby/Nearby"),
  }),
  defineRoute({
    path: "/fare",
    title: "Route and fare",
    nav: { label: "Fare", icon: ticket },
    params: { from: stationEndParam, to: stationEndParam },
    load: () => import("./features/fare/FareScreen"),
  }),
  defineRoute({
    path: "/line",
    title: "Line 6",
    nav: { label: "Line", icon: line },
    params: {},
    load: () => import("./features/line/LineScreen"),
  }),
  defineRoute({
    path: "/settings",
    title: "Settings",
    nav: { label: "Settings", icon: settings },
    params: {},
    load: () => import("./features/settings/SettingsScreen"),
  }),
  defineRoute({
    path: "/station",
    title: "Station",
    params: { station: stationEndParam },
    load: () => import("./features/station/StationScreen"),
  }),
  // planning#356: the Google Maps notice and the privacy facts; no tab, reached from Settings; a reading page.
  defineRoute({
    path: "/terms",
    title: "Terms and privacy",
    params: {},
    layout: "page",
    load: () => import("./features/terms/TermsScreen"),
  }),
];

// The entry matches paths before this lazy module has loaded (planning#207), so the matcher lives with navigation.
export { matchRoute } from "./navigation";
// How AppRoutes draws a screen loads with the table, not with the entry (planning#207).
export { Kept } from "./route-screens";
