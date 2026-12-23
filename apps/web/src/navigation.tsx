import { useSyncExternalStore } from "react";
import type { ComponentProps, ReactElement } from "react";

/**
 * Client-side navigation on the History API, no library (METRO-159, METRO-169, ADR-0028). The Navigation API is
 * Baseline only since 2026 and the app supports Safari 16.4, so it is not used. The URL is the state: it is read
 * from `location`, changed by `navigate` (and `Link`) or by the browser's Back and Forward (`popstate`). The page
 * also counts its navigations, so a screen can tell the first load from an arrival.
 */
const listeners = new Set<() => void>();
let navigations = 0;

function changed(): void {
  for (const listener of listeners) listener();
}

/** The pathname and query last seen, so a fragment-only change is not counted as an arrival. */
let shown = "";
const place = (): string => window.location.pathname + window.location.search;

function popped(): void {
  arrivalTarget = null;
  const now = place();
  if (now !== shown) navigations += 1;
  shown = now;
  changed();
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) {
    shown = place();
    window.addEventListener("popstate", popped);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("popstate", popped);
  };
}

/**
 * planning#305: a station's own page, `/station/<id>`, is read as its route's form, `/station?station=<id>`, so the
 * route table, its typed params and the privacy check see one form. A query after it joins the station's, so the
 * route refuses it as it refuses any query it does not take. planning#306: a fare pair's page, `/fare/<from>/<to>`, is
 * read as `/fare?from=<from>&to=<to>` the same way.
 */
const PAGE = /^\/(?:station\/([^/]+)|fare\/([^/]+)\/([^/]+))\/?$/u;
/** A page path as its route's path; any other path as it is. */
const pageRoute = (path: string): string =>
  path.replace(PAGE, (_page, station?: string) => (station ? "/station" : "/fare"));
const pathname = (): string => pageRoute(window.location.pathname);
const search = (): string => {
  const page = PAGE.exec(window.location.pathname);
  if (!page) return window.location.search;
  // planning#304: each segment is one encoded value, so an `&` or `=` in it adds no parameter.
  const [, station, from = "", to = ""] = page;
  const query = new URLSearchParams(station ? { station } : { from, to });
  for (const [name, value] of new URLSearchParams(window.location.search))
    query.append(name, value);
  return `?${query}`;
};
const count = (): number => navigations;

// Each hook passes its reader as the server snapshot too (planning#244): the prerender of `/` runs on a document at
// `/`, and hydration then reads the real URL, which draws the same tree wherever the prerendered page is served.

/** The current pathname; re-renders its component when it changes. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, pathname, pathname);
}

/** The current query string (`""`, or starting with `?`); re-renders its component when it changes. */
export function useSearch(): string {
  return useSyncExternalStore(subscribe, search, search);
}

/** How many navigations this page has made: 0 on the first load, one more per `navigate` and per Back or Forward. */
export function useNavigations(): number {
  return useSyncExternalStore(subscribe, count, count);
}

/** A pathname without its trailing slashes (the root stays `/`), as the route table writes paths; a page of its own is its route's. */
export const routePath = (path: string): string =>
  path.length > 1 ? pageRoute(path).replace(/\/+$/u, "") : path;

/** The route that owns `path` (a trailing slash does not matter), or the first route when none does. */
export function matchRoute<T extends { readonly path: string }>(
  table: readonly [T, ...T[]],
  path: string,
): T {
  const clean = routePath(path);
  return table.find((entry) => entry.path === clean) ?? table[0];
}

/** The route table's paths, registered by `AppRoutes`; `navigate` goes only to these. */
let routePaths: ReadonlySet<string> = new Set();

export function setRoutePaths(paths: readonly string[]): void {
  routePaths = new Set(paths);
}

/** Whether the route table registered by `AppRoutes` has this path (the command palette offers only these). */
export const isRoutePath = (path: string): boolean => routePaths.has(path);

/**
 * A selector inside the arriving screen that takes focus instead of its `h1` (planning#195: the palette's "Use my
 * location" lands on the existing button). Each navigation sets or clears it, so it never outlives its own arrival.
 */
let arrivalTarget: string | null = null;

/** The focus target of the latest navigation, or null for the screen's `h1`. */
export const arrivalFocus = (): string | null => arrivalTarget;

export interface NavigateOptions {
  readonly replace?: boolean;
  readonly focus?: string | null;
}

/**
 * How `navigate` checks a URL and changes history (`navigate.ts`; ADR-0035 amendment, planning#366): set when the route
 * table module is evaluated, before any route table is registered and so before anything can navigate.
 */
export const historyActions: { go?: (to: string, options?: NavigateOptions) => void } = {};

/** Records a navigation `navigate.ts` has made: its focus target, and one more navigation for a new entry. */
export function navigated(focus: string | null, pushed: boolean): void {
  arrivalTarget = focus;
  if (pushed) navigations += 1;
  shown = place();
  changed();
}

/**
 * Goes to a same-origin path of a route with a new history entry, or `replace`s the current one; `focus` names a
 * selector in the arriving screen that takes focus instead of its `h1`. Throws on a URL it refuses (`navigate.ts`), and
 * before the route table has loaded.
 */
export function navigate(to: string, options?: NavigateOptions): void {
  if (historyActions.go === undefined) throw new Error("navigate() before the route table");
  historyActions.go(to, options);
}

type LinkProps = Omit<ComponentProps<"a">, "href" | "onClick" | "target"> & {
  readonly href: string;
};

/**
 * An in-app link: a plain primary click (or Enter) navigates in the page; a click with a modifier key or another
 * button keeps the browser's own behaviour (a new tab or window), as does any click before a route table is
 * registered (a page load).
 */
export function Link({ href, children, ...rest }: LinkProps): ReactElement {
  return (
    <a
      {...rest}
      href={href}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        // The app's route table loads after first paint (planning#207); until it has, the browser follows the link.
        if (routePaths.size === 0) return;
        event.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}
