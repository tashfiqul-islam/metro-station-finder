import { importLibrary, setOptions } from "@googlemaps/js-api-loader";

import { MAPS_VERSION } from "./config";

/**
 * The loader's `region`: map tiles, labels and Places biasing follow Bangladesh, never the browser's IP locale.
 * `language` is left out on purpose; setting it is a separate decision.
 */
const MAPS_REGION = "BD";

/** The parts of `@googlemaps/js-api-loader` v2 that are used, so a test can supply a fake. */
interface LoaderDeps<Places, Routes, Maps> {
  readonly setOptions: (options: { key: string; v: string; region: string }) => void;
  readonly places: () => Promise<Places>;
  readonly routes: () => Promise<Routes>;
  readonly maps: () => Promise<Maps>;
}

/** What one load gives: the `maps` library, and the other two, which can still be on their way. */
interface Libraries<Places, Routes, Maps> {
  readonly maps: Maps;
  readonly rest: Promise<{ readonly places: Places; readonly routes: Routes }>;
}

export interface Loader<Places, Routes, Maps> {
  readonly load: (apiKey: string) => Promise<Libraries<Places, Routes, Maps>>;
  /**
   * Forgets a failed load so the next `load` tries again. Called only when the connection returns; options are set
   * once, because the Google loader ignores a second `setOptions`.
   */
  readonly reset: () => void;
}

/**
 * Loads the Maps JavaScript API once, when the first caller asks. The first call sets the options and imports the
 * `places`, `routes` and `maps` libraries together, so one script request serves all three; every later call returns
 * the same promise. It gives the `maps` library as soon as that is in. Importing `maps` alone first is no faster: Google
 * then fetches the modules the map shares with search only after its main script has run. A failure is kept, not
 * retried, because each attempt is another request to Google: a page reload is the retry.
 */
export function createLoader<Places, Routes, Maps>(
  deps: LoaderDeps<Places, Routes, Maps>,
): Loader<Places, Routes, Maps> {
  let loading: Promise<Libraries<Places, Routes, Maps>> | undefined;
  let optionsSet = false;
  return {
    load: (apiKey) => {
      loading ??= (async () => {
        // Offline, the script request is bound to fail, so none starts. The rejection is kept like any failure until
        // `reset`, which `startMaps` calls when the connection returns.
        if (!navigator.onLine) throw new Error("no network connection");
        if (!optionsSet) {
          optionsSet = true;
          deps.setOptions({ key: apiKey, v: MAPS_VERSION, region: MAPS_REGION });
        }
        const maps = deps.maps();
        const rest = Promise.all([deps.places(), deps.routes()]).then(([places, routes]) => ({
          places,
          routes,
        }));
        // Whoever reads `rest` handles its failure; with no map library nobody gets to read it.
        rest.catch(() => null);
        return { maps: await maps, rest };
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
});

export const loadLibraries = loader.load;
export const resetLibraries = loader.reset;
