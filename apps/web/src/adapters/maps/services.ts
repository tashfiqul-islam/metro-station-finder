import type { PlaceSearchService, RouteService } from "./context";
import { loadLibraries } from "./libraries";
import { createPlaceSearch } from "./place-search";
import { createRouteService } from "./routes";

/**
 * The Google-facing half of the adapter (planning#177, ADR-0030), in its lazy chunk: fetched on the first request,
 * never with the page. Loads the Maps libraries once and wraps them in the services a feature reads through
 * `useMaps()`; nothing Google-shaped leaves it.
 */
export async function loadMaps(
  apiKey: string,
): Promise<{ readonly places: PlaceSearchService; readonly routes: RouteService }> {
  const { places, routes } = await loadLibraries(apiKey);
  return { places: createPlaceSearch(places), routes: createRouteService(routes.Route) };
}
