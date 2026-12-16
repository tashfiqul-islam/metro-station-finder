import { isWalkingPace } from "@metro/core";
import type { WalkingPace } from "@metro/core";
import { useSyncExternalStore } from "react";

import { readStored, stored, writeStored } from "../storage";

/**
 * The walking pace (planning#193), on the storage seam as `msf:v1:pace`. Settings writes it and Nearby reads it;
 * both load this module in their own chunks, never the entry. The choice made on this page is also kept in memory,
 * so blocked or full storage still changes the page for this visit.
 */
const paceStore = stored("pace", isWalkingPace);
export const PACE_KEY = paceStore.key;

let chosen: WalkingPace | null = null;
const listeners = new Set<() => void>();

/** This page's choice, else the saved one; nothing saved, blocked storage or a stray value read as Normal. */
export function readPace(): WalkingPace {
  return chosen ?? readStored(paceStore) ?? "normal";
}

/** Saves the pace (a blocked store is ignored) and tells every reader on this page. */
export function setPace(pace: WalkingPace): void {
  chosen = pace;
  writeStored(paceStore, pace);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The current pace; a change re-renders every reader in place. A prerendered page (planning#300) draws Normal until
 * React has adopted it, then the saved one.
 */
export function usePace(): WalkingPace {
  return useSyncExternalStore(subscribe, readPace, () => "normal");
}
