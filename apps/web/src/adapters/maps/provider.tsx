import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { readMapsKey } from "./config";
import { MapsContext, UNAVAILABLE } from "./context";
import type { MapsState } from "./context";
import type { LoaderFakes } from "./index";

/** The adapter chunk, fetched on the first `load()`. Outside the component because the React Compiler cannot compile `import()` (planning#171). */
const loadAdapter = () => import("./index");

interface ProviderProps extends LoaderFakes {
  readonly children: ReactNode;
  /** Tests pass a key or `null`; the app reads the build-time key. */
  readonly apiKey?: string | null;
}

/**
 * The app's one Maps provider (planning#177, ADR-0030), above every screen, so hiding or showing a screen never
 * asks again. Only this small part is in the entry: the first `load()` (the first focus of the search field, the
 * first route request, or the first map interaction on a route that opts in; ADR-0009 amendment 3) fetches the
 * adapter chunk, whose `startMaps` loads the Maps JavaScript API once and reports
 * each state here. Mounting it loads nothing (METRO-114). With no key nothing ever loads and the status is
 * `unavailable`; a chunk that cannot be fetched reads as unavailable too (visible states, never silent ones), and
 * its cause is dropped, as a failed script's is (it can carry a URL).
 */
export function MapsProvider({ children, apiKey = readMapsKey(), ...fakes }: ProviderProps) {
  /** The loader's stop: `undefined` until started; `null` once the provider is gone, so a late chunk starts nothing. */
  const stop = useRef<(() => void) | null>(undefined);
  /** Set by the first `load()`: later calls, even in the same commit (StrictMode, two callers), change nothing. */
  const asked = useRef(false);
  /** What the loader last reported; nothing until the first request. */
  const [reported, setReported] = useState<MapsState>();
  useEffect(() => {
    stop.current = undefined;
    return () => {
      stop.current?.();
      stop.current = null;
    };
  }, []);
  return (
    <MapsContext
      value={
        reported ??
        (apiKey === null
          ? UNAVAILABLE
          : {
              ...UNAVAILABLE,
              status: "idle",
              // Idempotent for the provider's lifetime (`context.ts`): one loader, so one watchdog and listener.
              load: () => {
                if (asked.current) return;
                asked.current = true;
                setReported({ ...UNAVAILABLE, status: "loading" });
                void loadAdapter().then(
                  ({ startMaps }) =>
                    stop.current === null || (stop.current = startMaps(apiKey, setReported, fakes)),
                  () => setReported(UNAVAILABLE),
                );
              },
            })
      }
    >
      {children}
    </MapsContext>
  );
}
