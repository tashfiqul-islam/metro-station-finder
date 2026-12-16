import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";

import { useHydrated } from "../hydrated";
import { Icon } from "../icons/Icon";
import { monitor } from "../icons/shapes/monitor";
import { moon } from "../icons/shapes/moon";
import { sun } from "../icons/shapes/sun";
import { reducedMotion } from "../motion";
import { shellCopy } from "../shell/copy";
import {
  THEME_KEY,
  applyPreference,
  appliedPreference,
  nextPreference,
  readPreference,
  restorePreference,
  savePreference,
  subscribePreference,
} from "./theme";
import type { ThemePreference } from "./theme";

/** True while the button applies its own press, so the same-page signal cannot pull a pending press back. */
let applying = false;

/** Applies, saves and shows a preference. Idempotent, so a reveal that fails after running it is harmless. */
function applyTheme(next: ThemePreference, show: (preference: ThemePreference) => void): void {
  applying = true;
  try {
    applyPreference(next, document.documentElement);
  } finally {
    applying = false;
  }
  savePreference(next);
  show(next);
}

/** Loads the reveal module and runs the change inside it; a module that cannot load (offline) still changes the theme. */
async function reveal(
  apply: () => void,
  origin: { readonly x: number; readonly y: number },
): Promise<void> {
  try {
    const { revealTheme } = await import("./reveal");
    await revealTheme(apply, origin);
  } catch {
    apply();
  }
}

/** Static, so module-level: the React Compiler adds no per-instance cache for them (first-visit budget, planning#294). */
const themeIcons = (
  <>
    <Icon icon={monitor} />
    <Icon icon={sun} />
    <Icon icon={moon} />
  </>
);

/**
 * Header button: System, Light, Dark, System. The preference is read once from storage (the boot script has
 * already applied it to `<html>`), saved on change, and revealed with a View Transition where available (loaded
 * on first use). Other open tabs follow: a `storage` event for the theme key (or a cleared store) and every
 * `pageshow` (a back-forward cache restore may have missed events) re-read the saved choice and apply it at
 * once, with no reveal, and never save it (METRO-133); a choice blocked or full storage could not keep stays for
 * this visit (`restorePreference`). A theme applied elsewhere on this page (the Settings screen,
 * planning#193) reaches the button through the same-page signal of `theme.ts`. Each press cycles from the latest choice, kept in a ref,
 * so presses made before React re-renders move one step each. Known limitation (METRO-119, Confirmed with
 * Playwright 1.64 on WebKit 27.2, Chromium and Firefox): while the ~560 ms reveal runs, the
 * `::view-transition` overlay takes hit-testing
 * (`document.elementFromPoint` returns `<html>`), so a press in that window never reaches the button and is
 * lost. `pointer-events: none` on the pseudo-elements does not lift it in Chromium or WebKit. The owner
 * accepted this on 2026-11-11; revisit only if real users hit it. The overlap in `reveal.ts` (the first
 * reveal's `finally` removes `html.vt-theme` while a second transition runs) is unreachable while presses
 * cannot get through.
 */
export function ThemeToggle(): ReactElement {
  const [preference, setPreference] = useState<ThemePreference>(() => readPreference());
  const latest = useRef(preference);
  // The prerender of `/` cannot know the saved theme (planning#244): until hydration the label names System, and the
  // icon is always the applied theme's, chosen by `shell.css` from the `data-theme` the boot script set before paint.
  const shown = useHydrated() ? preference : "system";
  const next = nextPreference(shown);

  useEffect(() => {
    // Any theme applied on this page but not by a press here: show it and cycle from it.
    const unsubscribe = subscribePreference(() => {
      if (applying) return;
      const applied = appliedPreference();
      latest.current = applied;
      setPreference(applied);
    });
    // Another tab's choice (storage) or a back-forward cache restore (pageshow): re-read and apply at once, with
    // no reveal and never a write, so two tabs cannot echo each other. A null key is localStorage.clear().
    function sync(): void {
      applyPreference(restorePreference(), document.documentElement);
    }
    function onStorage(event: StorageEvent): void {
      if (event.key === THEME_KEY || event.key === null) sync();
    }
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", sync);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", sync);
    };
  }, []);

  function change(event: { currentTarget: HTMLElement }): void {
    const target = nextPreference(latest.current);
    latest.current = target;
    // Without the API, or under reduced motion, the change is immediate and the reveal module is never fetched.
    if (!("startViewTransition" in document) || reducedMotion()) {
      applyTheme(target, setPreference);
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const origin = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    // A later press or a Settings choice made while this reveal waits supersedes it: it then applies nothing.
    void reveal(() => {
      if (latest.current === target) applyTheme(target, setPreference);
    }, origin);
  }

  return (
    <button
      type="button"
      className="icon-btn theme-btn"
      aria-label={shellCopy.themeButton(shellCopy.themeName[shown], shellCopy.themeName[next])}
      onClick={change}
    >
      {themeIcons}
    </button>
  );
}
