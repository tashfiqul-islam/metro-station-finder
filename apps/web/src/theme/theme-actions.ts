import { reducedMotion } from "../motion";
import {
  THEME_KEY,
  applyPreference,
  appliedPreference,
  nextPreference,
  restorePreference,
  savePreference,
  subscribePreference,
} from "./theme";
import type { ThemePreference } from "./theme";
import type { ThemeActions } from "./ThemeToggle";
import { themeActions } from "./ThemeToggle";

/**
 * What the theme button does (ADR-0035 amendment, 2026-12-24, planning#366): its press and how it follows a theme
 * chosen elsewhere. `ThemeToggle` draws the button and calls these through `themeActions`; this module fills that
 * object when the route table chunk is evaluated (`lazy-hooks.ts`), so it stays out of the first-visit entry. Hydration
 * and every fresh render of a built page wait for the route table (ADR-0037), so no press waits on a fetch, offline
 * too once the offline worker has the chunk.
 */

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

/**
 * Another tab's choice (storage) or a back-forward cache restore (pageshow): re-read and apply at once, with no reveal
 * and never a write, so two tabs cannot echo each other. A null key is localStorage.clear().
 */
function sync(): void {
  applyPreference(restorePreference(), document.documentElement);
}
function onStorage(event: StorageEvent): void {
  if (event.key === THEME_KEY || event.key === null) sync();
}

const actions: ThemeActions = {
  watch: (latest, show) => {
    // Any theme applied on this page but not by a press here: show it and cycle from it.
    const unsubscribe = subscribePreference(() => {
      if (applying) return;
      const applied = appliedPreference();
      latest.current = applied;
      show(applied);
    });
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", sync);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", sync);
    };
  },
  change: (event, latest, show) => {
    const target = nextPreference(latest.current);
    latest.current = target;
    // Without the API, or under reduced motion, the change is immediate and the reveal module is never fetched.
    if (!("startViewTransition" in document) || reducedMotion()) {
      applyTheme(target, show);
      return;
    }
    const box = event.currentTarget.getBoundingClientRect();
    const origin = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    // A later press or a Settings choice made while this reveal waits supersedes it: it then applies nothing.
    void reveal(() => {
      if (latest.current === target) applyTheme(target, show);
    }, origin);
  },
};

/** Fills `themeActions`; `lazy-hooks.ts` calls it with the route table, and the web tests' setup once per file. */
export function startThemeActions(): void {
  Object.assign(themeActions, actions);
}
