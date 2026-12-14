import { vi } from "vitest";

/**
 * Stubs `window.matchMedia` with lists shaped like the browser's `MediaQueryList` (planning#237): an `EventTarget`
 * with `matches`, `media` and `onchange`, so a hook that listens for `change` works as it does in a browser.
 * `matches(query)` decides each list's answer. Undo it with `vi.unstubAllGlobals()`.
 */
export function stubMatchMedia(matches: (query: string) => boolean): void {
  vi.stubGlobal("matchMedia", (query: string): MediaQueryList =>
    Object.assign(new EventTarget(), {
      matches: matches(query),
      media: query,
      onchange: null,
      addListener() {},
      removeListener() {},
    }),
  );
}
