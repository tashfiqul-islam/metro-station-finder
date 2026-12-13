/**
 * METRO-75: reads the Map table of docs/README.md (`path | kind` rows). The byte-cap gate
 * (`agent-docs-size.ts`) uses it to tell a capped guide from an exempt runbook. Pure functions over text.
 */

/** A map row: first cell a backticked docs path (trailing `/` = directory prefix), second a kind word. */
const ROW = /^\|\s*`(docs\/[^`]+)`\s*\|\s*([a-z-]+)\s*\|/u;

/** Path-to-kind rows of the README map, in file order. */
export function parseKindMap(readme: string): ReadonlyMap<string, string> {
  const map = new Map<string, string>();
  for (const line of readme.split(/\r?\n/u)) {
    const match = ROW.exec(line);
    if (match?.[1] && match[2]) map.set(match[1], match[2]);
  }
  return map;
}

/** Kind of a file: an exact row wins, otherwise the longest directory prefix. */
export function kindOf(path: string, map: ReadonlyMap<string, string>): string | undefined {
  const exact = map.get(path);
  if (exact) return exact;
  let best: string | undefined;
  let bestLength = -1;
  for (const [key, kind] of map)
    if (key.endsWith("/") && path.startsWith(key) && key.length > bestLength) {
      best = kind;
      bestLength = key.length;
    }
  return best;
}
