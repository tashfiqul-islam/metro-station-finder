import type { MakeBaseMap } from "./base-map";
import type { BaseMapFactory, MapsState, PlaceSearchService, RouteService } from "./context";
import { resetLibraries } from "./libraries";
import { readRootToken } from "./map-style";
import type { ReadToken } from "./map-style";
import { loadMaps } from "./services";

declare global {
  interface Window {
    /** Google calls this global when the key is refused (Context7-verified, Maps JavaScript "Events" page). */
    gm_authFailure?: () => void;
  }
}

function noop(): void {}

// The same value as `UNAVAILABLE` in `context.ts`, written here so this chunk imports nothing from the entry: an
// import from the entry made the bundler split React out of it into a chunk of its own (planning#177 measurement).
const UNAVAILABLE: MapsState = { status: "unavailable", routes: null, places: null, load: noop };

/** How long the Maps script may take before the libraries count as failed. */
export const LOAD_WATCHDOG_MS = 20_000;

/** What `MapsProvider` publishes while the libraries load (asking again changes nothing). */
const LOADING: MapsState = { ...UNAVAILABLE, status: "loading" };

export interface LoaderFakes {
  /** Tests pass a fake loader; the app loads the libraries and their services (`loadMaps`). */
  readonly load?:
    | ((apiKey: string) => Promise<{
        readonly places: PlaceSearchService;
        readonly routes: RouteService;
        readonly makeMap?: MakeBaseMap;
      }>)
    | undefined;
  /** Tests pass the token values; the app reads the page's computed style. */
  readonly read?: ReadToken | undefined;
  /** Forgets a failed load; called when the connection returns after a failure that happened offline. */
  readonly reset?: (() => void) | undefined;
}

/**
 * The Maps loader (planning#177, ADR-0030), the entry of the adapter's lazy chunk (the `src/adapters/maps/index.ts`
 * deferred shell root of ADR-0029): `MapsProvider` starts it on the first
 * request. It loads the Maps libraries once and reports each state: ready, or unavailable when the load fails or
 * the watchdog gives up (a late answer is then ignored, and the page reads as unavailable until it is reloaded). A
 * load that failed while the browser was offline is tried again when it reports the connection back. Returns a
 * stop function: after it, nothing is reported and nothing is tried again. No React here, so the chunk shares no
 * React code with the entry.
 *
 * Ready also offers the base map factory (planning#197). Google's `gm_authFailure` (a refused key, and possibly the
 * daily map-load cap: Unverified until the owner's live run) and a `Map` constructor that throws make Maps
 * unavailable for good: the shell then draws the schematic again, and nothing is retried.
 */
export function startMaps(
  apiKey: string,
  report: (state: MapsState) => void,
  { load = loadMaps, reset = resetLibraries, read = readRootToken }: LoaderFakes,
): () => void {
  let stopped = false;
  /** Set by a refused key or a map that could not be made: nothing later is reported as ready. */
  let refused = false;
  let stopAttempt = noop;
  const refuse = (): void => {
    if (stopped || refused) return;
    refused = true;
    stopAttempt();
    report(UNAVAILABLE);
  };
  window.gm_authFailure = refuse;
  const baseMapOf = (makeMap: MakeBaseMap | undefined): BaseMapFactory | undefined =>
    makeMap === undefined
      ? undefined
      : (element, theme, onReady, onFail, line) => {
          if (refused) return null;
          const made = makeMap(element, theme, onReady, read, onFail, line);
          if (made === null) refuse();
          return made;
        };
  const readyState = (
    places: PlaceSearchService,
    routes: RouteService,
    makeMap: MakeBaseMap | undefined,
  ): MapsState => {
    const baseMap = baseMapOf(makeMap);
    return {
      status: "ready",
      routes,
      places,
      load: noop,
      ...(baseMap === undefined ? {} : { baseMap }),
    };
  };
  const retry = (): void => {
    if (refused) return;
    reset();
    report(LOADING);
    attempt();
  };
  function attempt(): void {
    let settled = false;
    const finish = (state: MapsState): void => {
      if (settled || stopped || refused) return;
      settled = true;
      clearTimeout(timer);
      report(state);
    };
    const fail = (): void => {
      if (settled || stopped) return;
      finish(UNAVAILABLE);
      if (!navigator.onLine) window.addEventListener("online", retry, { once: true });
    };
    const timer = setTimeout(fail, LOAD_WATCHDOG_MS);
    stopAttempt = () => clearTimeout(timer);
    // The cause of a failure is dropped on purpose: its message can carry the script URL, which holds the key.
    try {
      load(apiKey).then(
        ({ places, routes, makeMap }) => finish(readyState(places, routes, makeMap)),
        fail,
      );
    } catch {
      // A loader that throws before it returns a promise fails like one that rejects.
      fail();
    }
  }
  attempt();
  return () => {
    stopped = true;
    stopAttempt();
    window.removeEventListener("online", retry);
    Reflect.deleteProperty(window, "gm_authFailure");
  };
}
