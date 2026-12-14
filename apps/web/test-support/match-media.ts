import { vi } from "vitest";

/**
 * A `MediaQueryList` as the browser shapes it. happy-dom's `EventTarget` calls `onchange` for a `change` event, as a
 * browser does; the legacy `addListener` and `removeListener` are aliases for the `change` listener pair.
 */
class StubMediaQueryList extends EventTarget {
  onchange: EventListener | null = null;
  readonly media: string;
  readonly matches: boolean;

  constructor(media: string, matches: boolean) {
    super();
    this.media = media;
    this.matches = matches;
  }

  addListener(listener: EventListener | null): void {
    if (listener) this.addEventListener("change", listener);
  }

  removeListener(listener: EventListener | null): void {
    if (listener) this.removeEventListener("change", listener);
  }
}

/**
 * Stubs `window.matchMedia` with lists shaped like the browser's `MediaQueryList` (planning#237), so a hook that
 * listens for `change` works as it does in a browser. `matches(query)` decides each list's answer. Undo it with
 * `vi.unstubAllGlobals()`.
 */
export function stubMatchMedia(matches: (query: string) => boolean): void {
  vi.stubGlobal("matchMedia", (query: string) => new StubMediaQueryList(query, matches(query)));
}
