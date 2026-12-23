import type { Coordinate } from "@metro/core";
import { useEffect, useRef, useState } from "react";

import type { MapsState, WalkingRoute } from "../../adapters/maps/context";
import type { TravelMode } from "../../adapters/maps/routes";

export type RouteView =
  | { readonly phase: "idle" }
  | { readonly phase: "loading" }
  | { readonly phase: "success"; readonly route: WalkingRoute }
  | { readonly phase: "failure" };

type RouteResult =
  | { readonly key: string; readonly route: WalkingRoute }
  | { readonly key: string; readonly route: null };

/**
 * A route request that has not answered by now is given up on (a callback that never fires must not leave
 * "Finding the walking route" on screen for ever). The late answer is ignored.
 */
export const ROUTE_WATCHDOG_MS = 15_000;

function noop(): void {}

/**
 * Waits for one request: `answer` gets the route, or null when it failed, and `done` runs either way. Outside the
 * hook because the React Compiler cannot compile a `finally` clause (planning#171). The cause is dropped on
 * purpose: its message can carry coordinates or a URL.
 */
async function settle(
  pending: Promise<WalkingRoute>,
  answer: (route: WalkingRoute | null) => void,
  done: () => void,
): Promise<void> {
  try {
    answer(await pending);
  } catch {
    answer(null);
  } finally {
    done();
  }
}

/**
 * The walking (or, planning#355, car) route of one result (METRO-114): exactly one request per key, made from this effect
 * and nowhere else. The caller mounts it only for a good device fix or a chosen place (never for a rough
 * position or a picked station), so a null origin or destination asks for nothing. A car route is asked for only
 * once its mode is chosen (the caller passes null ends until then). The first request also asks the
 * provider to load the Maps libraries. A result that was replaced unmounts this hook: the request is then never
 * made (if the libraries were still loading) or its answer is ignored (if it was in flight). The view is
 * derived from the key, so a stale answer is never shown. Nothing here keeps the error: its message can carry
 * coordinates or a URL.
 */
export function useWalkingRoute(
  maps: MapsState,
  origin: Coordinate | null,
  destination: Coordinate | null,
  mode: TravelMode = "walk",
): RouteView {
  const { routes: service, status, load } = maps;
  const [result, setResult] = useState<RouteResult | null>(null);
  /**
   * The one request of this result's key. Effects can run again for the same key (StrictMode's second run, a
   * `service` object that changes after an answer or a watchdog failure was stored): they attach to this
   * request instead of making another, so a result never asks twice.
   */
  const requested = useRef<{
    readonly key: string;
    readonly pending: Promise<WalkingRoute>;
  } | null>(null);
  const key =
    origin === null || destination === null
      ? null
      : `${mode}:${origin.lat},${origin.lng}>${destination.lat},${destination.lng}`;

  useEffect(() => {
    if (key === null || origin === null || destination === null) return noop;
    if (service === null) {
      load();
      return noop;
    }
    if (requested.current?.key !== key) {
      requested.current = {
        key,
        pending: (mode === "walk" ? service.walk : service.drive)(origin, destination),
      };
    }
    const { pending } = requested.current;
    let current = true;
    const timer = setTimeout(() => {
      // Cleanup and every answer clear this timer, so it only ever fires for a request still wanted.
      setResult({ key, route: null });
      current = false;
    }, ROUTE_WATCHDOG_MS);
    void settle(
      pending,
      (route) => {
        if (current) setResult(route === null ? { key, route: null } : { key, route });
      },
      () => clearTimeout(timer),
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [service, key, origin, destination, mode, load]);

  if (key === null) return { phase: "idle" };
  if (result?.key === key) {
    return result.route === null ? { phase: "failure" } : { phase: "success", route: result.route };
  }
  // No service yet: wait while the library loads, fail visibly when it never will.
  if (service === null && status === "unavailable") return { phase: "failure" };
  return { phase: "loading" };
}
