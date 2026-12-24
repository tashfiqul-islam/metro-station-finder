import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

import { useHydrated } from "../hydrated";
import { Icon } from "../icons/Icon";
import { monitor } from "../icons/shapes/monitor";
import { moon } from "../icons/shapes/moon";
import { sun } from "../icons/shapes/sun";
import { shellCopy } from "../shell/copy";
import { nextPreference, readPreference } from "./saved";
import type { ThemePreference } from "./saved";

/** The button's behaviour (`theme-actions.ts`): its press, and following a theme chosen elsewhere. */
export interface ThemeActions {
  /** Follows a theme applied elsewhere (this page, another tab, a back-forward restore); returns its cleanup. */
  readonly watch: (
    latest: { current: ThemePreference },
    show: (preference: ThemePreference) => void,
  ) => () => void;
  /** A press: the next theme after the latest choice. */
  readonly change: (
    event: { readonly currentTarget: HTMLElement },
    latest: { current: ThemePreference },
    show: (preference: ThemePreference) => void,
  ) => void;
}

/**
 * The button's behaviour loads with the route table, so the entry holds only what the button draws. Empty until
 * `theme-actions.ts` fills it; when the route table could not load, a press changes nothing.
 */
export const themeActions: Partial<ThemeActions> = {};

/** Static, so module-level: the React Compiler adds no per-instance cache for them. */
const themeIcons = (
  <>
    <Icon icon={monitor} />
    <Icon icon={sun} />
    <Icon icon={moon} />
  </>
);

/**
 * Header button: System, Light, Dark, System. The preference is read once from storage (the boot script has already
 * applied it to `<html>`), saved on change, and revealed with a View Transition where available. Other open tabs
 * follow: a `storage` event and every `pageshow` re-read the saved choice and apply it at once, and never save it. A
 * theme applied elsewhere on this page (the Settings screen) reaches the button through the same-page signal of
 * `theme.ts`. Each press cycles from the latest choice, kept in a ref, so presses made before React re-renders move
 * one step each.
 *
 * Known limitation: while the 560 ms reveal runs, the `::view-transition` overlay takes hit-testing, so a press in
 * that window is lost. `pointer-events: none` on the pseudo-elements does not lift it. `reveal.ts` relies on it: two
 * reveals started by a press never overlap.
 */
export function ThemeToggle(): ReactElement {
  const [preference, setPreference] = useState<ThemePreference>(() => readPreference());
  const latest = useRef(preference);
  // The prerender cannot know the saved theme: until hydration the label names System, and the icon is always the
  // applied theme's, chosen by `shell.css` from the `data-theme` the boot script set before paint.
  const shown = useHydrated() ? preference : "system";
  const next = nextPreference(shown);

  useEffect(() => themeActions.watch?.(latest, setPreference), []);

  return (
    <button
      type="button"
      className="icon-btn theme-btn"
      aria-label={shellCopy.themeButton(shellCopy.themeName[shown], shellCopy.themeName[next])}
      onClick={(event) => themeActions.change?.(event, latest, setPreference)}
    >
      {themeIcons}
    </button>
  );
}
