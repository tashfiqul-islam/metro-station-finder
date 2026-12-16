import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * False in the build-time prerender of each route and while React adopts that markup (planning#244, planning#300,
 * ADR-0037); true once the
 * page is React's own, and from the start on a page React renders itself. React reads the server snapshot in both of
 * the first two cases and re-renders with the client one right after hydration, so what a component draws while this
 * is false must not depend on the browser.
 */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
