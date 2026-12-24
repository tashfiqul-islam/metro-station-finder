import { loadHooks } from "./lazy-feature";
import { startNavigate } from "./navigate";
import { sheetsApplied } from "./route-screens";
import { startSheetActions } from "./shell/sheet-actions";
import { startThemeActions } from "./theme/theme-actions";

/**
 * Sets the lazy-load hooks of `lazy-feature.tsx`. `routes.tsx` calls it once, as the route table module is evaluated,
 * so the code stays out of the entry. The entry reads the hooks when a load settles, so they also cover the shell
 * parts whose loads start before this module runs.
 *
 * - `applied`: a loaded feature draws once its stylesheets apply, as a screen does. WebKit holds a loaded sheet back
 * while another stylesheet is still loading, and the part would draw unstyled meanwhile.
 *
 * - `failed`: a load the page's own departure cut short is no failure. From `beforeunload` WebKit cancels the
 * stylesheet requests in flight while the old page stays on screen, and Vite's preload helper rejects. A failure
 * after `beforeunload` shows only if the page is still alive 3 s later (Stop, Esc, a 204, a download).
 *
 * The `beforeunload` handler stays for the page's life; it does not keep a page out of the back-forward cache. It is
 * the handler property, not a listener, because it is shorter; nothing else sets it.
 *
 * shortcut: a load that settles before the route table has run is not covered; move this into `lazy-feature.tsx` once
 * the first-visit JS budget has room for it.
 *
 * It also fills the actions of `navigate`, the sheet and the theme button: hydration and every fresh render of a
 * built page wait for this module.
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
