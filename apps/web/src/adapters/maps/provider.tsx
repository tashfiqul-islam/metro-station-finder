import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { ReactNode } from "react";

import { readMapsKey } from "./config";
import { MapsContext, UNAVAILABLE } from "./context";
import type { MapsState } from "./context";
import type { LoaderFakes } from "./index";
import { leanConnection } from "./lean";

/**
 * The adapter chunk, fetched on the first `load()`. Outside the component because the React Compiler cannot compile
 * `import()`.
 */
const loadAdapter = () => import("./index");

interface ProviderProps extends LoaderFakes {
  readonly children: ReactNode;
  /** Tests pass a key or `null`; the app reads the build-time key. */
  readonly apiKey?: string | null;
  /**
   * The shown route loads Google when the app opens. Asked from here, in the entry, so the adapter chunk is fetched
   * beside the map layer's chunk, not after it.
   */
  readonly loadOnOpen?: boolean;
  /** Tests pass the connection's Data Saver and 2G reading; the app reads the browser's (`leanConnection`). */
  readonly lean?: () => boolean;
}

/**
 * The app's one Maps provider, above every screen, so hiding or showing a screen never asks again. The first `load()`
 * fetches the adapter chunk, whose `startMaps` loads the Maps JavaScript API once and reports each state here.
 * Mounting it loads nothing unless `loadOnOpen` asks. With no key nothing ever loads and the status is `unavailable`;
 * a chunk that cannot be fetched reads as unavailable too, and its cause is dropped, because it can carry a URL.
 */
export function MapsProvider({
  children,
  apiKey = readMapsKey(),
  loadOnOpen = false,
  lean = leanConnection,
  ...fakes
}: ProviderProps) {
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
  // Idempotent for the provider's lifetime (`context.ts`): one loader, so one watchdog and listener.
  const load = (): void => {
    if (apiKey === null || asked.current) return;
    asked.current = true;
    setReported({ ...UNAVAILABLE, status: "loading" });
    void loadAdapter().then(
      ({ startMaps }) =>
        stop.current === null || (stop.current = startMaps(apiKey, setReported, fakes)),
      () => setReported(UNAVAILABLE),
    );
  };
  const loadOnce = useEffectEvent(load);
  // On Data Saver or a 2G connection the map layer offers "Show Google map" instead. Opened offline, the map loads
  // once the connection returns. Either way it waits for the window's load event: a script added before it holds that
  // event back, and the page's after-load work with it.
  useEffect(() => {
    if (!loadOnOpen || lean()) return () => {};
    const ask = (): void => loadOnce();
    const afterLoad = (): void => {
      if (document.readyState === "complete") loadOnce();
      else window.addEventListener("load", ask, { once: true });
    };
    if (navigator.onLine) afterLoad();
    else window.addEventListener("online", afterLoad, { once: true });
    return () => {
      window.removeEventListener("online", afterLoad);
      window.removeEventListener("load", ask);
    };
  }, [loadOnOpen, lean]);
  return (
    <MapsContext
      value={reported ?? (apiKey === null ? UNAVAILABLE : { ...UNAVAILABLE, status: "idle", load })}
    >
      {children}
    </MapsContext>
  );
}
