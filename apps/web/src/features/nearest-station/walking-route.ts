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

/** A request that has not answered by now is given up on, so "Finding the walking route" never stays for ever. */
export const ROUTE_WATCHDOG_MS = 15_000;

function noop(): void {}

/**
 * Waits for one request: `answer` gets the route, or null when it failed, and `done` runs either way. Outside the hook
 * because the React Compiler cannot compile a `finally` clause. The cause is dropped on purpose: its message can carry
 * coordinates or a URL.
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
 * The walking or car route of one result: one request per key, made from this effect and nowhere else. A null origin or
 * destination asks for nothing. The first request also asks the provider to load the Maps libraries. The view is
 * derived from the key, so a stale answer is never shown.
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
   * The one request of this key. Effects can run again for the same key (StrictMode, a new `service` object): they
   * attach to this request instead of asking Google twice.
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
