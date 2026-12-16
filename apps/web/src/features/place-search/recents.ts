import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { useSyncExternalStore } from "react";

import { readStored, stored, writeStored } from "../../storage";

/** At most this many recent stations are kept and listed, newest first (planning#308). */
export const MAX_RECENTS = 5;

/**
 * The stored form: up to five distinct known station ids split by one space, or "" for none. Station ids only: a
 * place's label is Google content, which ADR-0009 forbids storing, so only stations are remembered (planning#308).
 */
function isRecentList(value: unknown): value is string {
  if (value === "") return true;
  if (typeof value !== "string") return false;
  const ids = value.split(" ");
  return (
    ids.length <= MAX_RECENTS && new Set(ids).size === ids.length && ids.every(isKnownStationId)
  );
}

const recentsStore = stored("recents", isRecentList);
export const RECENTS_KEY = recentsStore.key;

/**
 * This page's list when storage refused it (blocked or full), so recents still work for this visit. Null while
 * storage holds the list: storage is then the one list for every tab, so a clear in another tab stays cleared.
 */
let kept: string | null = null;
const listeners = new Set<() => void>();

function readRaw(): string {
  return kept ?? readStored(recentsStore) ?? "";
}

function split(raw: string): readonly StationId[] {
  return raw === "" ? [] : raw.split(" ").filter(isKnownStationId);
}

/** The recent station ids, newest first; nothing saved, blocked storage or a stray value read as none. */
export function readRecents(): readonly StationId[] {
  return split(readRaw());
}

/** Replaces the list (Clear writes none, Undo writes the old list back) and tells every reader on this page. */
export function setRecents(ids: readonly StationId[]): void {
  const value = ids.join(" ");
  writeStored(recentsStore, value);
  kept = readStored(recentsStore) === value ? null : value;
  for (const listener of listeners) listener();
}

/** Puts a chosen station first, drops its older entry and keeps the newest five. */
export function addRecent(id: StationId): void {
  setRecents([id, ...readRecents().filter((other) => other !== id)].slice(0, MAX_RECENTS));
}

/** Calls `listener` after a change on this page, or in another tab of this device (the `storage` event). */
export function subscribeRecents(listener: () => void): () => void {
  const fromOtherTab = (event: StorageEvent): void => {
    // A null key is another tab clearing all of storage.
    if (event.key === RECENTS_KEY || event.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", fromOtherTab);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", fromOtherTab);
  };
}

/** The recent station ids; a prerendered page (planning#300) has none until React has adopted it. */
export function useRecents(): readonly StationId[] {
  return split(useSyncExternalStore(subscribeRecents, readRaw, () => ""));
}
