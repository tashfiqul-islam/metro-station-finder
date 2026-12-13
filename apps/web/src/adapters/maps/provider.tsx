import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";

import { readMapsKey } from "./config";
import { MapsContext, UNAVAILABLE } from "./context";
import type { MapsState, PlaceSearchService, RouteService } from "./context";
import { loadOnRequest, resetOnRequest } from "./on-request";

function noop(): void {}

/** How long the Maps script may take before the libraries count as failed. */
export const LOAD_WATCHDOG_MS = 20_000;

/** The services over the loaded libraries: plain ports, nothing Google-shaped. */
interface Loaded {
  readonly places: PlaceSearchService;
  readonly routes: RouteService;
}

/** Loads the Maps libraries and their services; the real one is `loadOnRequest`. */
type Load = (apiKey: string) => Promise<Loaded>;

const IDLE_STATE = { status: "idle", routes: null } as const;
const LOADING_STATE = { status: "loading", routes: null } as const;

interface LoaderProps {
  readonly apiKey: string;
  readonly load: Load;
  /** Forgets a failed load; called when the connection returns after a failure that happened offline. */
  readonly reset: () => void;
  readonly children: ReactNode;
}

type Libraries = Loaded | "failed" | "failed-no-connection" | null;

function Loader({ apiKey, load, reset, children }: LoaderProps) {
  const [libraries, setLibraries] = useState<Libraries>(null);
  /** Nothing loads until something asks (METRO-114). Bumped to ask again after an offline failure. */
  const [asked, setAsked] = useState(0);
  const askedOnce = asked > 0;
  const request = useCallback((): void => setAsked((count) => (count === 0 ? 1 : count)), []);

  useEffect(() => {
    if (asked === 0) return noop;
    let current = true;
    const fail = (): void => {
      if (!current) return;
      current = false;
      setLibraries(navigator.onLine ? "failed" : "failed-no-connection");
    };
    // A script that neither loads nor errors must not leave the search and the route waiting for ever. A late
    // answer is ignored (the same page then reads as unavailable until it is reloaded).
    const timer = setTimeout(fail, LOAD_WATCHDOG_MS);
    void (async () => {
      try {
        const loaded = await load(apiKey);
        if (current) {
          current = false;
          setLibraries(loaded);
        }
      } catch {
        // The cause is dropped on purpose: its message can carry the script URL, which holds the key.
        fail();
      } finally {
        clearTimeout(timer);
      }
    })();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [apiKey, load, asked]);

  // A load that failed while the browser was offline is tried again when it reports the connection back.
  useEffect(() => {
    if (libraries !== "failed-no-connection") return noop;
    const retry = (): void => {
      reset();
      setLibraries(null);
      setAsked((count) => count + 1);
    };
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [libraries, reset]);

  const state = useMemo<MapsState>(() => {
    if (libraries === null)
      return { ...(askedOnce ? LOADING_STATE : IDLE_STATE), places: null, load: request };
    if (libraries === "failed" || libraries === "failed-no-connection") {
      return { ...UNAVAILABLE, load: request };
    }
    return { status: "ready", routes: libraries.routes, places: libraries.places, load: request };
  }, [libraries, askedOnce, request]);

  return <MapsContext value={state}>{children}</MapsContext>;
}

interface ProviderProps {
  readonly children: ReactNode;
  /** Tests pass a key or `null`; the app reads the build-time key. */
  readonly apiKey?: string | null;
  /** Tests pass a fake loader; the app uses the real one. */
  readonly load?: Load;
  readonly reset?: () => void;
}

/**
 * Loads the Maps JavaScript API once, and only when a feature asks with `load()` (the first search that needs
 * places, the first walking route): mounting it loads nothing (METRO-114). With no key nothing ever loads and the
 * status is `unavailable` (a visible state, never a silent one). One provider sits above every screen
 * (planning#177, ADR-0030), so hiding or showing a screen never asks again; the adapter's Google-facing chunk is
 * fetched on the first request too.
 */
export function MapsProvider({
  children,
  apiKey = readMapsKey(),
  load = loadOnRequest,
  reset = resetOnRequest,
}: ProviderProps) {
  if (apiKey === null) return <MapsContext value={UNAVAILABLE}>{children}</MapsContext>;
  return (
    <Loader apiKey={apiKey} load={load} reset={reset}>
      {children}
    </Loader>
  );
}
