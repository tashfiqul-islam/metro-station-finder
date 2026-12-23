import type { Station } from "@metro/core";

/** A station that matches the typed text. `range` is the matched part of the name (start, end), or null when only an alias or nothing in particular matched. */
export interface StationMatch {
  readonly station: Station;
  readonly range: readonly [number, number] | null;
}

/** Spaces, hyphens and the zero-width joiners Bangla keyboards insert. */
const IGNORED = /\s|-|\u200C|\u200D/u;

/**
 * NFC, lower case, Bangla digits as ASCII digits, spaces, hyphens and zero-width joiners removed: "Mirpur - 11",
 * "mirpur11", "মিরপুর-১১" and "মিরপুর 11" each compare equal to their own kind. NFC makes a typed precomposed
 * letter (U+09DC "ড়") equal to the stored decomposed one. The ignored characters go first: a joiner left in place
 * blocks NFC from composing a vowel sign typed in two parts (U+09C7 U+200D U+09BE stays apart from U+09CB).
 */
export function normalizeName(text: string): string {
  return text
    .replaceAll(new RegExp(IGNORED.source, "gu"), "")
    .normalize("NFC")
    .toLowerCase()
    .replaceAll(/[\u09E6-\u09EF]/gu, (digit) => String(digit.charCodeAt(0) - 0x09e6));
}

/** The station's other spellings searched without a highlight: its aliases and its Bangla name. */
export function otherNames(station: Station): readonly string[] {
  return station.bn === undefined ? station.aliases : [...station.aliases, station.bn];
}

/** The matched part of `name` for a normalized `needle`: indexes into the original text, so the match can be wrapped. */
function nameRange(name: string, needle: string): readonly [number, number] | null {
  const kept: number[] = [];
  let flat = "";
  for (let index = 0; index < name.length; index += 1) {
    const char = name.charAt(index);
    if (!IGNORED.test(char)) {
      flat += char.toLowerCase();
      kept.push(index);
    }
  }
  const at = flat.indexOf(needle);
  const first = kept[at];
  const last = kept[at + needle.length - 1];
  if (at < 0 || first === undefined || last === undefined) return null;
  return [first, last + 1];
}

/**
 * Case-insensitive substring match over names, aliases and Bangla names, compared by `normalizeName` (handoff
 * `interactions.md`). Dataset order is kept. Empty text matches every station.
 */
export function matchStations(
  stations: readonly Station[],
  query: string,
): readonly StationMatch[] {
  const needle = normalizeName(query);
  if (needle === "") return stations.map((station) => ({ station, range: null }));
  const found: StationMatch[] = [];
  for (const station of stations) {
    const range = nameRange(station.name, needle);
    if (range !== null) found.push({ station, range });
    else if (otherNames(station).some((other) => normalizeName(other).includes(needle))) {
      found.push({ station, range: null });
    }
  }
  return found;
}

/** The name in three parts around the match, for wrapping the middle one. */
export function splitName(
  name: string,
  range: StationMatch["range"],
): readonly [string, string, string] {
  if (range === null) return [name, "", ""];
  return [name.slice(0, range[0]), name.slice(range[0], range[1]), name.slice(range[1])];
}
