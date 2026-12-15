import { useSyncExternalStore } from "react";

function subscribe(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

const read = (): boolean => navigator.onLine;

/**
 * Whether the browser reports a connection (`navigator.onLine`), re-read on the `online` and `offline` events, so
 * the shell's offline chip (planning#160) and place search (METRO-114) follow the connection as it changes. A
 * browser that says online can still have no route to Google (the load then fails visibly); one that says it has
 * no connection is believed: place search is not offered.
 */
export function useOnline(): boolean {
  // The prerender of `/` and hydration draw the online page (planning#244); React re-renders right after if offline.
  return useSyncExternalStore(subscribe, read, () => true);
}
