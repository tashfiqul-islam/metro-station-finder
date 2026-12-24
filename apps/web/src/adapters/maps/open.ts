import { readMapsKey } from "./config";
import { leanConnection } from "./lean";

/** The adapter's lazy chunk. Outside any component, because the React Compiler cannot compile `import()`. */
export const loadAdapter = () => import("./index");

/**
 * Runs `ask` when the app may load Google without being asked, and returns a cancel. Never on Data Saver or a 2G
 * connection, where the map layer offers "Show Google map" instead. Opened offline, it waits for the connection. It
 * always waits for the window's load event: a script added before it holds the event back, and the page's after-load
 * work (the worker's registration, web vitals) with it.
 */
export function whenOpen(ask: () => void, lean: () => boolean = leanConnection): () => void {
  if (lean()) return () => {};
  const afterLoad = (): void => {
    if (document.readyState === "complete") ask();
    else window.addEventListener("load", ask, { once: true });
  };
  if (navigator.onLine) afterLoad();
  else window.addEventListener("online", afterLoad, { once: true });
  return () => {
    window.removeEventListener("online", afterLoad);
    window.removeEventListener("load", ask);
  };
}

/**
 * Asks Google for its libraries before React has hydrated the page, which takes a slow phone hundreds of milliseconds.
 * The loader keeps its one load, so `MapsProvider` finds this one, or its failure, and reports it. `wanted` is read when
 * the moment comes: a rider who has moved to a page without Google's map by then loads nothing.
 */
export function openMaps(wanted: () => boolean, apiKey: string | null = readMapsKey()): void {
  if (apiKey === null) return;
  const ask = async (): Promise<void> => {
    const { loadLibraries, resetLibraries } = await loadAdapter();
    try {
      await loadLibraries(apiKey);
    } catch {
      // The connection can be back before the provider sees this failure, and it would then wait for no reconnection.
      if (!navigator.onLine) resetLibraries();
    }
  };
  whenOpen(() => {
    // A chunk that cannot be fetched is reported by the provider, which asks for it too.
    if (wanted()) ask().catch(() => null);
  });
}
