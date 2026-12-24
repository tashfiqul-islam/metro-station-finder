import { loadHooks } from "./lazy-feature";
import { startNavigate } from "./navigate";
import { sheetsApplied } from "./route-screens";
import { startSheetActions } from "./shell/sheet-actions";
import { startThemeActions } from "./theme/theme-actions";

/**
 * Sets the lazy-load hooks of `lazy-feature.tsx` (planning#268). `routes.tsx` calls it once, as the route table
 * module is evaluated (planning#207); the code stays out of the entry, which has no room for it (ADR-0035). The entry
 * reads the hooks when a load settles, not when it starts, so they also cover the deferred shell parts, whose loads
 * start at the first render, before this module runs.
 *
 * - `applied`: a loaded feature draws once its stylesheets apply, as a screen does (planning#254). WebKit holds a
 *   loaded deferred shell part's sheet back while another stylesheet is still loading; the part would draw unstyled
 *   meanwhile, and the sheet's late arrival restyles it (and starts its transitions) after the page looked settled.
 * - `failed`: a load the page's own departure cut short is no failure. From `beforeunload` (a reload, a navigation
 *   away) WebKit cancels the requests in flight and fires `error` on their stylesheet links, while the old page stays
 *   on screen until the next one commits; Vite's preload helper rejects with a plain `Error`, and the boundary would
 *   draw its failure region and report a render error. A failure after `beforeunload` shows only once the page is
 *   still alive 3 s later. In the WebKit probe on a loaded machine `pagehide` came about 900 ms after the cancel; a
 *   navigation that never commits (Stop, Esc, a 204, a download) shows the failure after 3 s.
 *
 * The `beforeunload` handler stays for the page's life: scoping it to loads in flight needs a signal when a load
 * starts, and the shell parts' loads start before this module runs, so that signal would have to be in the entry. It
 * is the handler property, not a listener (shorter, for the route table's preload budget); nothing else sets it. A
 * `beforeunload` handler no longer keeps a page out of the back-forward cache: web.dev "Back/forward cache"
 * (https://web.dev/articles/bfcache, read 2026-12-15), and Firefox since Mozilla bug 1837045 (mdn/content#46214,
 * closed as completed by mdn/content#46218 on 2026-10-25).
 *
 * shortcut: a load that settles before the route table has run is not covered (it draws or fails as before); move
 * this into `lazy-feature.tsx` once the first-visit JS budget has room for it.
 *
 * It also fills the actions of `navigate`, the sheet and the theme button (`navigate.ts`, `sheet-actions.ts`,
 * `theme-actions.ts`; ADR-0035 amendment, planning#366): hydration and every fresh render of a built page wait for
 * this module (ADR-0037).
 */
export function startLazyHooks(): void {
  startNavigate();
  startSheetActions();
  startThemeActions();
  loadHooks.applied = sheetsApplied;
  onbeforeunload = () => {
    loadHooks.failed = new Promise((resolve) => setTimeout(resolve, 3000));
  };
}
