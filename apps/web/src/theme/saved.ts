/**
 * The saved theme as the first paint reads it: the part of `theme.ts` the entry needs (ADR-0035 amendment,
 * planning#366). Applying, saving and the same-page signal are `theme.ts`, which loads with the route table.
 */
import { readStored, stored } from "../storage-read";
import type { Store } from "../storage-read";

export type ThemePreference = "system" | "light" | "dark";

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

/**
 * The saved theme, on the storage seam (METRO-169). `public/theme-boot.js` reads the same key, then the legacy
 * `msf-theme`, before first paint; keep them identical. The first read here moves a legacy value to the new key.
 */
export const themeStore = stored("theme", isThemePreference, "msf-theme");
export const THEME_KEY = themeStore.key;

const NEXT: Record<ThemePreference, ThemePreference> = {
  system: "light",
  light: "dark",
  dark: "system",
};

export const nextPreference = (current: ThemePreference): ThemePreference => NEXT[current];

/** The saved preference. Blocked or throwing storage, a missing key or a stray value all read as "system". */
export function readPreference(storage?: Store | null): ThemePreference {
  return readStored(themeStore, storage) ?? "system";
}
