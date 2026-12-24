import { useSyncExternalStore } from "react";

const never = () => () => {};

/**
 * False in the build-time prerender and while React adopts that markup; true once the page is React's own, and from
 * the start on a page React renders itself. What a component draws while this is false must not depend on the
 * browser.
 */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
