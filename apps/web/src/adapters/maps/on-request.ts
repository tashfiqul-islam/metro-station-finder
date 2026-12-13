import type { PlaceSearchService, RouteService } from "./context";

/** Set when a failed load should be forgotten before the next one (the connection came back, METRO-114). */
let retry = false;

/**
 * The provider's real loader (planning#177, ADR-0030): the first request fetches the adapter's Google-facing chunk
 * (`./index`), which then loads the Maps libraries. Until something asks, neither our adapter code nor anything
 * from Google is loaded.
 */
export async function loadOnRequest(
  apiKey: string,
): Promise<{ readonly places: PlaceSearchService; readonly routes: RouteService }> {
  const maps = await import("./index");
  if (retry) {
    retry = false;
    maps.resetLibraries();
  }
  return maps.loadMaps(apiKey);
}

/** The next `loadOnRequest` forgets a failed load first, so it is tried again. */
export function resetOnRequest(): void {
  retry = true;
}
