/**
 * METRO-75: reads the Map table of docs/README.md (`path | kind` rows). Every docs file must match a row
 * and every row must match a file, so agents can reach each document from the map. The byte-cap gate
 * (`agent-docs-size.ts`) uses the kinds to tell a capped guide from an exempt runbook. Pure functions over text.
 */

/** Problems between the docs file list (root-relative, `/` separated) and the README map. */
export function structureProblems(files: readonly string[], readme: string): string[] {
  const map = parseKindMap(readme);
  const problems: string[] = [];
  for (const path of map.keys()) {
    const matches = path.endsWith("/")
      ? files.some((file) => file.startsWith(path))
      : files.includes(path);
    if (!matches) problems.push(`map row ${path} matches no file`);
  }
  for (const file of files) {
    const kind = kindOf(file, map);
    if (!kind) problems.push(`${file} has no row in docs/README.md`);
    // planning#261: evidence lives only in the live folder; older evidence moves to the archive tag.
    else if (kind === "evidence" && !file.startsWith("docs/evidence/"))
      problems.push(`${file} is evidence outside docs/evidence/`);
  }
  return problems;
}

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
