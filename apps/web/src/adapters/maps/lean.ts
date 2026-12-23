/** The effective connection types too slow to load Google's map unasked (Network Information API). */
const SLOW = new Set(["slow-2g", "2g"]);

/**
 * Whether the visitor asked to save data, or the connection is too slow, for the map to load from Google on open
 * (planning#353). Data Saver is read as the service worker reads it (`sw/worker.ts`); a browser without the Network
 * Information API (Firefox, Safari) reports neither, so the map loads.
 */
export function leanConnection(
  connection: unknown = Reflect.get(navigator, "connection"),
): boolean {
  if (typeof connection !== "object" || connection === null) return false;
  const type: unknown = Reflect.get(connection, "effectiveType");
  return (
    Reflect.get(connection, "saveData") === true || (typeof type === "string" && SLOW.has(type))
  );
}
