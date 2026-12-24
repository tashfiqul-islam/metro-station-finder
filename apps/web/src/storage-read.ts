/**
 * The one way the app keeps a value in `localStorage` (METRO-169, ADR-0028). Each entry is a closed set of
 * strings with a guard, under a versioned key `msf:v<version>:<name>`; a new format is a new version that names
 * the old key as `legacyKey`, and the first read moves the value across. Privacy rule: a preference or a station
 * id only, never a position, a place or a coordinate (`writeStored` throws on anything that looks like one).
 * Storage may be blocked or full: every access is guarded, a read then gives null and a write lasts this page.
 *
 * This module is the read side, which the first paint needs (the saved theme); `storage.ts` adds the write and
 * loads with the route table (ADR-0035 amendment, planning#366).
 */
export interface Stored<T extends string> {
  readonly key: string;
  readonly accepts: (value: unknown) => value is T;
  /** The key an earlier release wrote this value under, read once and moved to `key`. */
  readonly legacyKey?: string;
}

/** The part of `Storage` the seam uses; a test passes its own. */
export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const VERSION = 1;

export function stored<T extends string>(
  name: string,
  accepts: (value: unknown) => value is T,
  legacyKey?: string,
): Stored<T> {
  return {
    key: `msf:v${String(VERSION)}:${name}`,
    accepts,
    ...(legacyKey === undefined ? {} : { legacyKey }),
  };
}

/** Reading `window.localStorage` itself can throw (blocked site data), so the access is guarded too. */
export function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** The saved value, or null when there is none, it is not one the entry accepts, or storage is blocked. */
export function readStored<T extends string>(
  entry: Stored<T>,
  storage: Store | null = safeStorage(),
): T | null {
  try {
    const value = storage?.getItem(entry.key) ?? null;
    if (value !== null || entry.legacyKey === undefined) return entry.accepts(value) ? value : null;
    const legacy = storage?.getItem(entry.legacyKey);
    if (!entry.accepts(legacy)) return null;
    try {
      storage?.setItem(entry.key, legacy);
      storage?.removeItem(entry.legacyKey);
    } catch {
      // The move could not be written (storage full): the legacy value still holds, as theme-boot.js painted it.
    }
    return legacy;
  } catch {
    return null;
  }
}
