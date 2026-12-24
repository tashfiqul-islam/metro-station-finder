import { looksLikePosition } from "./privacy";
import { safeStorage } from "./storage-read";
import type { Store, Stored } from "./storage-read";

export { readStored, stored } from "./storage-read";
export type { Store, Stored } from "./storage-read";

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
