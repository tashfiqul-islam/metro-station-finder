import { useCallback, useEffect, useRef, useState } from "react";

import { useSheet } from "../../shell/use-sheet";

/** Moves keyboard focus to the map (its one tab stop), where the current station is highlighted. */
function focusMap(): void {
  // The keyboard stop, not the marks svg Google's pane holds once the base map is shown (planning#197).
  const map = document.querySelector<SVGElement>(".line-map svg.map");
  if (typeof map?.focus === "function") map.focus();
}

/**
 * "Show on map", shared by Nearby and Station detail (planning#194, extracted from Nearby unchanged): the sheet drops
 * to peek and keyboard focus moves to the map. A full sheet hides the map (shell.css), and a hidden element cannot
 * take focus, so focus moves once that snap has committed, not in the click handler.
 */
export function useShowOnMap(): () => void {
  const { snap, setSnap } = useSheet();
  /** Presses, and how many of them have moved focus. */
  const [shows, setShows] = useState(0);
  const shown = useRef(0);

  useEffect(() => {
    if (shows === shown.current || snap === "full") return;
    shown.current = shows;
    focusMap();
  }, [shows, snap]);

  return useCallback((): void => {
    setSnap("peek");
    setShows((count) => count + 1);
  }, [setSnap]);
}
