import type { PaletteAction } from "./palette-model";

/**
 * All fixed text of the command palette and its trigger (planning#195; English only). The shell's own copy is
 * `shell/copy.ts`; the palette keeps its text here so it loads with the palette's chunks.
 */
export const paletteCopy = {
  /** The dialog's name, the input's label and the trigger's text. */
  name: "Search stations and actions",
  placeholder: "Type a station or action",
  results: "Results",
  actionsGroup: "Actions",
  stationsGroup: "Stations",
  action: {
    locate: "Use my location",
    fare: "Route and fare",
    line: "Line",
    settings: "Settings",
  } as const satisfies Record<Exclude<PaletteAction, "theme">, string>,
  /** Names the appearance the action switches to: the opposite of the one shown. */
  theme: (to: "dark" | "light"): string => `Switch to ${to} theme`,
  noResults: "No results",
  noResultsHint: "Try a station name, or an action like “Theme”.",
  keyNavigate: "Navigate",
  keyOpen: "Open",
  keyClose: "Close",
  esc: "Esc",
  /** The trigger's shortcut label: the handoff's fonts have no "⌘", so it shows only on Apple platforms. */
  shortcutApple: "⌘K",
  shortcutOther: "Ctrl K",
} as const;
