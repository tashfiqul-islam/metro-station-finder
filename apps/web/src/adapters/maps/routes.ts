import { walkingDistanceMeters } from "@metro/core";
import type { Coordinate } from "@metro/core";

import type { RouteService, WalkingRoute } from "./context";
import { requireInDhaka } from "./dhaka-guard";

/**
 * What we send: WALKING, or DRIVING without traffic (planning#355), with distance, duration and the path, and nothing
 * else. Neither the path nor `TRAFFIC_UNAWARE` is a billing trigger: no Pro or Enterprise feature is asked for, so the
 * request stays Compute Routes Essentials (planning#345, ADR-0009).
 */
type RouteRequest = {
  readonly origin: Coordinate;
  readonly destination: Coordinate;
  readonly fields: readonly string[];
} & (
  | { readonly travelMode: "WALKING" }
  | { readonly travelMode: "DRIVING"; readonly routingPreference: "TRAFFIC_UNAWARE" }
);

/** How the route is travelled: on foot, or by car (planning#355). */
export type TravelMode = "walk" | "drive";

export interface RouteResponse {
  readonly routes?:
    | readonly {
        readonly distanceMeters?: number | null | undefined;
        readonly durationMillis?: number | null | undefined;
        /** `google.maps.LatLngAltitude`s: `lat` and `lng` are number getters. */
        readonly path?: readonly { readonly lat: number; readonly lng: number }[] | undefined;
      }[]
    | undefined;
}

/** The one method used from the Maps `routes` library (`google.maps.routes.Route`), as we call it. */
export interface RouteApi {
  computeRoutes(request: RouteRequest): Promise<RouteResponse>;
}

/**
 * Cache key for a point, rounded to 4 decimals (about 11 m north-south, up to about 15 m diagonally at
 * Dhaka's latitude). Pressing "Use my location" again returns a slightly different fix every time, and
 * each new key would be another billable route request.
 */
function near(point: Coordinate): string {
  return `${point.lat.toFixed(4)},${point.lng.toFixed(4)}`;
}

/** Results by route pair, shared by every service made from the same library object. */
const caches = new WeakMap<object, Map<string, Promise<WalkingRoute>>>();

async function compute(
  api: RouteApi,
  origin: Coordinate,
  destination: Coordinate,
  mode: TravelMode,
): Promise<WalkingRoute> {
  // planning#358: the one place a route request is made, so every travel mode passes this guard first.
  requireInDhaka(origin, destination);
  // Essentials fields only (Google's SKU details for Compute Routes, read 2026-12-23): the path is not a Pro or
  // Enterprise trigger; traffic, waypoint options and traffic on polylines are, and none is asked for. A car route
  // names `TRAFFIC_UNAWARE`, Google's default (Maps JavaScript "Traffic options" and the `ComputeRoutesRequest`
  // reference, Context7, read 2026-12-23), so a changed default can never move it to Pro.
  const ends = {
    origin: { lat: origin.lat, lng: origin.lng },
    destination: { lat: destination.lat, lng: destination.lng },
    fields: ["distanceMeters", "durationMillis", "path"],
  };
  const { routes } = await api.computeRoutes(
    mode === "walk"
      ? { ...ends, travelMode: "WALKING" }
      : { ...ends, travelMode: "DRIVING", routingPreference: "TRAFFIC_UNAWARE" },
  );
  const first = routes?.[0];
  const meters = first?.distanceMeters;
  const millis = first?.durationMillis;
  const path = first?.path;
  if (
    typeof meters !== "number" ||
    typeof millis !== "number" ||
    path === undefined ||
    path.length < 2
  ) {
    throw new Error("No route");
  }
  return {
    distance: walkingDistanceMeters(meters),
    durationSeconds: Math.round(millis / 1000),
    // Plain coordinates: nothing Google-shaped leaves the adapter.
    path: path.map(({ lat, lng }) => ({ lat, lng })),
  };
}

/**
 * One request per (origin, destination, mode): a repeat or a StrictMode re-run reuses the pending or
 * finished result. A failure is dropped from the cache so a later explicit selection can try again;
 * nothing retries by itself, because every call is billable.
 */
export function createRouteService(api: RouteApi): RouteService {
  const cache = caches.get(api) ?? new Map<string, Promise<WalkingRoute>>();
  caches.set(api, cache);
  const route = (
    origin: Coordinate,
    destination: Coordinate,
    mode: TravelMode,
  ): Promise<WalkingRoute> => {
    const key = `${mode}:${near(origin)}>${near(destination)}`;
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const pending = compute(api, origin, destination, mode);
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
    return pending;
  };
  return {
    walk: (origin, destination) => route(origin, destination, "walk"),
    drive: (origin, destination) => route(origin, destination, "drive"),
  };
}
