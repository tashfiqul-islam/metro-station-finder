import { useContext, useEffect, useRef } from "react";

import { MapOverlayContext } from "./overlay-context";
import type { MapOverlay } from "./overlay-context";

export type { MapOverlay } from "./overlay-context";

/** A screen that shows nothing on the map. */
export const NO_OVERLAY: MapOverlay = {
  highlighted: [],
  position: null,
  trip: null,
  walk: null,
};

/** Whether two overlays draw the same thing, so an unchanged one causes no update. */
export function sameOverlay(a: MapOverlay, b: MapOverlay): boolean {
  return (
    a.highlighted.length === b.highlighted.length &&
    a.highlighted.every((id, index) => id === b.highlighted[index]) &&
    a.position?.lat === b.position?.lat &&
    a.position?.lng === b.position?.lng &&
    a.trip?.from === b.trip?.from &&
    a.trip?.to === b.trip?.to &&
    a.walk?.origin.lat === b.walk?.origin.lat &&
    a.walk?.origin.lng === b.walk?.origin.lng &&
    // The path is one array per route answer, so the same answer is the same array.
    a.walk?.path === b.walk?.path &&
    a.walk?.drive === b.walk?.drive &&
    a.walk?.time === b.walk?.time &&
    a.walk?.reversed === b.walk?.reversed
  );
}

/**
 * Shows `overlay` on the shell's map while this screen is the one on show (planning#177, ADR-0030). `AppRoutes`
 * keeps each route's overlay and draws only the shown route's, so leaving a route never leaves its marks on another
 * and a hidden screen's overlay is there again when it is shown. An overlay that draws what this screen last sent
 * is not sent again, so an unmemoized value causes no update. Throws outside `AppRoutes`, so a misplaced screen fails
 * visibly.
 */
export function useMapOverlay(overlay: MapOverlay): void {
  const set = useContext(MapOverlayContext);
  const sent = useRef<MapOverlay | null>(null);
  useEffect(() => {
    if (set === null) throw new Error("useMapOverlay needs AppRoutes");
    if (sent.current !== null && sameOverlay(sent.current, overlay)) return;
    sent.current = overlay;
    set(overlay);
  }, [set, overlay]);
}
