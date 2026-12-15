import { loadHooks } from "./lazy-feature";
import { sheetsApplied } from "./route-screens";

/**
 * Sets the lazy-load hooks of `lazy-feature.tsx` (planning#268). `routes.tsx` calls it once, as the route table
 * module is evaluated (planning#207), before the deferred shell parts' chunks arrive; the code stays out of the entry,
 * which has no room for it (ADR-0035).
 *
 * - `applied`: a loaded feature draws once its stylesheets apply, as a screen does (planning#254). WebKit holds a
 *   loaded deferred shell part's sheet back while another stylesheet is still loading; the part would draw unstyled
 *   meanwhile, and the sheet's late arrival restyles it (and starts its transitions) after the page looked settled.
 * - `failed`: a load the page's own departure cut short is no failure. From `beforeunload` (a reload, a navigation
 *   away) WebKit cancels the requests in flight and fires `error` on their stylesheet links, while the old page stays
 *   on screen until the next one commits; Vite's preload helper rejects with a plain `Error`, and the boundary would
 *   draw its failure region and report a render error. Such a failure waits until the page shows it stayed: a
 *   back-forward cache restore, or the rider's next press or key.
 *
 * shortcut: a load that settles before the route table has run is not covered (it draws or fails as before); move
 * this into `lazy-feature.tsx` once the first-visit JS budget has room for it.
 */
export function startLazyHooks(): void {
  loadHooks.applied = sheetsApplied;
  addEventListener("beforeunload", () => {
    loadHooks.failed = new Promise((resolve) => {
      for (const type of ["pageshow", "pointerdown", "keydown"])
        addEventListener(type, resolve, { capture: true, once: true });
    });
  });
}
