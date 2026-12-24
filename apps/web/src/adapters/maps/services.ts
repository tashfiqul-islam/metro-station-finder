import { createBaseMap } from "./base-map";
import type { MakeBaseMap } from "./base-map";
import type { PlaceSearchService, RouteService } from "./context";
import { loadLibraries } from "./libraries";
import { createPlaceSearch } from "./place-search";
import { createRouteService } from "./routes";

/**
 * The Google-facing half of the adapter (planning#177, ADR-0030), in its lazy chunk: fetched on the first request,
 * never with the page. Loads the Maps libraries once and wraps them in the services a feature reads through
 * `useMaps()`; nothing Google-shaped leaves it. The map maker is offered first, before the search and route libraries
 * are in.
 */
export async function loadMaps(
  apiKey: string,
  offerMap: (makeMap: MakeBaseMap) => void,
): Promise<{
  readonly places: PlaceSearchService;
  readonly routes: RouteService;
}> {
  const { maps, rest } = await loadLibraries(apiKey);
  offerMap((element, theme, onReady, read, onFail, line) =>
    createBaseMap<google.maps.Map>(maps, element, theme, onReady, read, onFail, line),
  );
  const { places, routes } = await rest;
  return { places: createPlaceSearch(places), routes: createRouteService(routes.Route) };
}
