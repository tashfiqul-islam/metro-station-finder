import { useSyncExternalStore } from "react";
import type { ComponentProps, ReactElement } from "react";

import { looksLikePosition } from "./privacy";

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

const pathname = (): string => window.location.pathname;
const search = (): string => window.location.search;
const count = (): number => navigations;

/** The current pathname; re-renders its component when it changes. */
export function usePathname(): string {
  return useSyncExternalStore(subscribe, pathname);
}

/** The current query string (`""`, or starting with `?`); re-renders its component when it changes. */
export function useSearch(): string {
  return useSyncExternalStore(subscribe, search);
}

/** How many navigations this page has made: 0 on the first load, one more per `navigate` and per Back or Forward. */
export function useNavigations(): number {
  return useSyncExternalStore(subscribe, count);
}

/**
 * Goes to a same-origin path with a new history entry. `replace` corrects the current entry instead: no new entry
 * and no arrival, so focus stays. Throws before the URL changes on another origin or on a query value that looks
 * like a position: the user's position never goes into the URL (ADR-0009), and a caller that tries is a bug.
 */
export function navigate(
  to: string,
  { replace = false }: { readonly replace?: boolean } = {},
): void {
  const url = new URL(to, window.location.href);
  if (url.origin !== window.location.origin)
    throw new RangeError("navigate() takes a same-origin path");
  const parts = [decodeURIComponent(url.pathname + url.hash), ...[...url.searchParams].flat()];
  if (parts.some(looksLikePosition)) throw new RangeError("A position never goes into the URL");
  if (replace) window.history.replaceState(null, "", url);
  else {
    window.history.pushState(null, "", url);
    navigations += 1;
  }
  shown = place();
  changed();
}

type LinkProps = Omit<ComponentProps<"a">, "href" | "onClick" | "target"> & {
  readonly href: string;
};

/**
 * An in-app link: a plain primary click (or Enter) navigates in the page; a click with a modifier key or another
 * button keeps the browser's own behaviour (a new tab or window).
 */
export function Link({ href, children, ...rest }: LinkProps): ReactElement {
  return (
    <a
      {...rest}
      href={href}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        navigate(href);
      }}
    >
      {children}
    </a>
  );
}
