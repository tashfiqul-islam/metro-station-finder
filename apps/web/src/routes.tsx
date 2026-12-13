import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import type { ReactNode } from "react";

import type { FeatureLoader } from "./lazy-feature";
import { looksLikePosition } from "./privacy";

/** Reads one query value: the typed value, or null when the text is not one. */
export type Param<T> = (raw: string) => T | null;

type ParamSpec = Readonly<Record<string, Param<unknown>>>;

/** The typed values of a route's query: each one optional, as a URL may leave it out. */
export type ParamValues<S extends ParamSpec> = {
  readonly [K in keyof S]?: S[K] extends Param<infer T> ? T : never;
};

/** A station on the line, by its public id. The one kind of place the URL may name (ADR-0028). */
export const stationParam: Param<StationId> = (raw) => (isKnownStationId(raw) ? raw : null);

/** What a routed screen receives. A screen fills the shell's map slot through `setMap`. */
export interface ScreenProps<V extends object = Readonly<Record<string, never>>> {
  readonly setMap: (map: ReactNode) => void;
  /** The route's typed query values; none when the URL had none or was refused. */
  readonly params: V;
}

/** What `AppRoutes` hands a route's loaded component: the map setter and the route's own query string. */
export interface RouteProps {
  readonly setMap: (map: ReactNode) => void;
  readonly search: string;
}

/**
 * One routed screen (METRO-159, METRO-169): its path, its document title, the query strings it takes and the lazy
 * loader of its chunk. Adding a screen is one `defineRoute` entry in `routes`: `AppRoutes` makes a lazy chunk of
 * the loader, fetched when the route first shows, keeps the screen alive once visited, sets the title and moves
 * focus to the screen's `h1` on arrival. The nav label and icon come with the tab bar (planning#160).
 */
export interface AppRoute {
  /** Pathname, with a leading slash and no trailing one (the root is `/`). */
  readonly path: string;
  readonly title: string;
  /** Whether this route takes the query string; a refused one is dropped from the URL. */
  readonly accepts: (search: string) => boolean;
  readonly load: FeatureLoader<RouteProps>;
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
  /** The query parameters the screen takes, by name. */
  readonly params: S;
  readonly load: FeatureLoader<ScreenProps<ParamValues<S>>>;
}

/** A route whose screen gets its query typed by `params`; the table itself holds every route alike. */
export function defineRoute<S extends ParamSpec>({
  path,
  title,
  params,
  load,
}: RouteSpec<S>): AppRoute {
  return {
    path,
    title,
    accepts: (search) => parseSearch(params, search) !== null,
    load: async () => {
      const { default: Screen } = await load();
      return {
        default: ({ setMap, search }: RouteProps) => (
          <Screen setMap={setMap} params={parseSearch(params, search) ?? {}} />
        ),
      };
    },
  };
}

/**
 * Only Nearby exists today. It is the app at every unknown path (a deep link gets the SPA shell and this screen).
 * One lazy boundary loads the whole screen: the nearest-station page, the Maps adapter, the schematic line map
 * and the station picker (METRO-112, ADR-0022). The Maps API loads only while the screen is on show.
 */
export const routes: RouteTable = [
  defineRoute({
    path: "/",
    title: "Nearest Metro station",
    params: {},
    load: async () => {
      const [{ Nearby }, { mapsAdapter }] = await Promise.all([
        import("./features/nearby/Nearby"),
        import("./adapters/maps"),
      ]);
      return { default: ({ setMap }) => <Nearby maps={mapsAdapter} setMap={setMap} /> };
    },
  }),
];

/** The route that owns `pathname` (a trailing slash does not matter), or the first route when none does. */
export function matchRoute<T extends { readonly path: string }>(
  table: readonly [T, ...T[]],
  pathname: string,
): T {
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/u, "") : pathname;
  return table.find((entry) => entry.path === clean) ?? table[0];
}
