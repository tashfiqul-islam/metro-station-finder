import { looksLikePosition } from "./privacy";

/**
 * The one way the app keeps a value in `localStorage` (METRO-169, ADR-0028). Each entry is a closed set of
 * strings with a guard, under a versioned key `msf:v<version>:<name>`; a new format is a new version that names
 * the old key as `legacyKey`, and the first read moves the value across. Privacy rule: a preference or a station
 * id only, never a position, a place or a coordinate (`writeStored` throws on anything that looks like one).
 * Storage may be blocked or full: every access is guarded, a read then gives null and a write lasts this page.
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
function safeStorage(): Storage | null {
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

/** Saves a value; a blocked or full store is ignored. Throws on a value the entry refuses or that looks like a position. */
export function writeStored<T extends string>(
  entry: Stored<T>,
  value: T,
  storage: Store | null = safeStorage(),
): void {
  if (!entry.accepts(value) || looksLikePosition(value))
    throw new RangeError("Refused a value for storage");
  try {
    storage?.setItem(entry.key, value);
  } catch {
    // Storage blocked or full: the value still applies to this page.
  }
}
