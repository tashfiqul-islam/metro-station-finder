import { useSyncExternalStore } from "react";

import type { MapTheme } from "../../adapters/maps/context";
import { appliedPreference, subscribePreference } from "../../theme/theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** The theme the page shows now: the chosen one, or the OS preference under System. */
export function shownTheme(): MapTheme {
  const preference = appliedPreference();
  if (preference !== "system") return preference;
  return window.matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

function subscribe(listener: () => void): () => void {
  const media = window.matchMedia(DARK_QUERY);
  media.addEventListener("change", listener);
  const stop = subscribePreference(listener);
  return () => {
    media.removeEventListener("change", listener);
    stop();
  };
}

/**
 * The shown theme, re-read on a theme choice (the toggle or Settings, `subscribePreference`) and on an OS change
 * under System (planning#197: the base map restyles on both).
 */
export function useMapTheme(): MapTheme {
  return useSyncExternalStore(subscribe, shownTheme);
}
