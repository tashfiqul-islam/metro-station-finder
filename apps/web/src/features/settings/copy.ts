import type { WalkingPace } from "@metro/core";

/**
 * All fixed text of the Settings screen (English only), from handoff.md revision 10. The theme names are the
 * header button's own (`shellCopy.themeName`), so the two always agree.
 */
export const settingsCopy = {
  eyebrow: "Preferences",
  heading: "Settings",
  theme: "Theme",
  pace: "Walking pace",
  paceName: { normal: "Normal", slower: "Slower" } as const satisfies Record<WalkingPace, string>,
  paceHint: "Slower adds about 60% to walking times.",
  // planning#308: the stations picked in search ("Recent stations" everywhere, CTO ruling); the toast is handoff.md's.
  recents: "Recent stations",
  clearRecents: "Clear recent stations",
  recentsHint: "Stations you pick in search are kept on this device only.",
  recentsCleared: "Recent stations cleared",
  // handoff.md, Data sources: "About line (rev 3)".
  about:
    "Station positions and the fare table are bundled with the app. Routes, place search and the base map come from Google.",
  // planning#356: the link to the Terms and privacy page.
  terms: "Terms and privacy",
} as const;
