import { importLibrary, setOptions } from "@googlemaps/js-api-loader";

import { MAPS_VERSION } from "./config";

/** The parts of `@googlemaps/js-api-loader` v2 that are used, so a test can supply a fake. */
interface LoaderDeps<Places, Routes, Maps, Core> {
  readonly setOptions: (options: { key: string; v: string }) => void;
  readonly places: () => Promise<Places>;
  readonly routes: () => Promise<Routes>;
  readonly maps: () => Promise<Maps>;
  readonly core: () => Promise<Core>;
}

/** What one load gives: the four libraries. */
interface Libraries<Places, Routes, Maps, Core> {
  readonly places: Places;
  readonly routes: Routes;
  readonly maps: Maps;
  readonly core: Core;
}

export interface Loader<Places, Routes, Maps, Core> {
  readonly load: (apiKey: string) => Promise<Libraries<Places, Routes, Maps, Core>>;
  /**
   * Forgets a failed load so the next `load` tries again. Called only when the connection returns (METRO-114);
   * options are set once, because the Google loader ignores a second `setOptions`.
   */
  readonly reset: () => void;
}

/**
 * Loads the Maps JavaScript API once, when the first caller asks (METRO-114: never at page load). The first call sets the options (key and pinned
 * version) and imports the `places`, `routes`, `maps` and `core` libraries
 * together (planning#197: `maps` for the base map; planning#230: `core` for its `Point`), so one script request serves
 * all four; every later call, a
 * StrictMode re-run or a remount returns the same promise. A failure is kept, not retried: a page reload is
 * the retry, because each attempt is another request to Google.
 */
export function createLoader<Places, Routes, Maps, Core>(
  deps: LoaderDeps<Places, Routes, Maps, Core>,
): Loader<Places, Routes, Maps, Core> {
  let loading: Promise<Libraries<Places, Routes, Maps, Core>> | undefined;
  let optionsSet = false;
  return {
    load: (apiKey) => {
      loading ??= (async () => {
        if (!optionsSet) {
          optionsSet = true;
          deps.setOptions({ key: apiKey, v: MAPS_VERSION });
        }
        const [places, routes, maps, core] = await Promise.all([
          deps.places(),
          deps.routes(),
          deps.maps(),
          deps.core(),
        ]);
        return { places, routes, maps, core };
      })();
      return loading;
    },
    reset: () => {
      loading = undefined;
    },
  };
}

const loader = createLoader({
  setOptions,
  places: () => importLibrary("places"),
  routes: () => importLibrary("routes"),
  maps: () => importLibrary("maps"),
  core: () => importLibrary("core"),
});

export const loadLibraries = loader.load;
export const resetLibraries = loader.reset;
