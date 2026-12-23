import { historyActions, isRoutePath, navigated, routePath } from "./navigation";
import type { NavigateOptions } from "./navigation";
import { looksLikePosition } from "./privacy";

/**
 * How `navigate` (`navigation.tsx`) checks a URL and changes history (ADR-0035 amendment, 2026-12-24, planning#366):
 * it loads with the route table, the first thing that can navigate, so it stays out of the first-visit entry. Until a
 * route table is registered a `Link` press is the browser's own, so no press waits on it.
 */

const SLUG_FRAGMENT = /^#[a-z][a-z0-9-]*$/u;

/**
 * How many in-app entries lie behind the current one (planning#194). `navigate` stores it in `history.state`: one
 * more on a new entry, the same on a replaced one. A first load, or an entry another page made, has none: 0.
 */
function depth(): number {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null || !("depth" in state)) return 0;
  return typeof state.depth === "number" ? state.depth : 0;
}

/**
 * Whether the browser's Back stays in this app: the current entry was reached by `navigate` from another entry of
 * this page. A deep link, and the deep-linked entry reached again with Back, answer false.
 */
export const canGoBackInApp = (): boolean => depth() > 0;

/**
 * Goes to a same-origin path with a new history entry. `replace` corrects the current entry instead: no new entry
 * and no arrival, so focus stays. Checks the path, the query values and the fragment before the URL changes, and
 * throws on another origin, a path that is not a route's, a fragment that is not a lowercase slug, or a query value
 * that looks like a position: the user's position never goes into the URL (ADR-0009), and a caller that tries is a
 * bug. Each of those is a `RangeError`; a path with a malformed percent escape throws `decodeURIComponent`'s `URIError`,
 * also before the URL changes (planning#304). `focus` names a selector in the arriving screen that takes focus instead of its `h1`.
 */
function go(to: string, { replace = false, focus = null }: NavigateOptions = {}): void {
  const url = new URL(to, window.location.href);
  if (url.origin !== window.location.origin)
    throw new RangeError("navigate() takes a same-origin path");
  if (!isRoutePath(routePath(url.pathname)))
    throw new RangeError("navigate() takes the path of a route");
  if (url.hash !== "" && !SLUG_FRAGMENT.test(url.hash))
    throw new RangeError("navigate() takes a fragment that is a lowercase slug");
  // A decoded path segment too: a station's page carries its id in the path (planning#305).
  const segments = url.pathname.split("/").map(decodeURIComponent);
  if ([...[...url.searchParams].flat(), ...segments].some(looksLikePosition))
    throw new RangeError("A position never goes into the URL");
  if (replace) window.history.replaceState({ depth: depth() }, "", url);
  else window.history.pushState({ depth: depth() + 1 }, "", url);
  navigated(focus, !replace);
}

/** Fills `historyActions`; `lazy-hooks.ts` calls it with the route table, and the web tests' setup once per file. */
export function startNavigate(): void {
  historyActions.go = go;
}
