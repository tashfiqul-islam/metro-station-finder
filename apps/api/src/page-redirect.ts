import { baselineDataset } from "@metro/core";
import type { Station } from "@metro/core";

const { stations } = baselineDataset;

/** A spelling as compared: lower case, with no spaces, hyphens or underscores ("Bijoy Sarani" is "bijoysarani"). */
const key = (text: string): string => text.toLowerCase().replaceAll(/[\s_-]/gu, "");

/** The station a URL segment names by its id, its name or an alias, in any case; undefined when none does. */
function stationNamed(segment: string): Station | undefined {
  const wanted = key(segment);
  return stations.find((station) =>
    [station.id, station.name, ...station.aliases].some((spelling) => key(spelling) === wanted),
  );
}

const STATION_PAGE = /^\/station\/([^/]+)\/?$/u;
const SAME_STATION_FARE = /^\/fare\/([^/]+)\/([^/]+)\/?$/u;

/**
 * planning#348 m5, m6: the canonical URL for a page path the Worker is sent (wrangler.jsonc `run_worker_first`), or
 * null when the path is canonical or names no station. `path` is the decoded path; `search` is the request's query
 * string ("" or "?…"), kept on the answer. Only station ids from the dataset ever reach the answer.
 *
 * - A station's page answers to its id, its name or an alias in any case (`/station/Farmgate`, `/station/shahbag`,
 *   `/station/bijoy-sarani`). The canonical page, with or without a trailing slash, is left to the assets.
 * - The same station twice, `/fare/<id>/<id>`, has no page of its own: it goes to the query form the screen itself
 *   writes (`/fare?from=<id>&to=<id>`). Production routes only exact ids here, so no other fare spelling is handled.
 */
export function canonicalPage(path: string, search: string): string | null {
  const station = STATION_PAGE.exec(path);
  if (station !== null) {
    const found = stationNamed(station[1] ?? "");
    if (found === undefined || found.id === station[1]) return null;
    return `/station/${found.id}${search}`;
  }
  const fare = SAME_STATION_FARE.exec(path);
  if (fare === null || fare[1] !== fare[2]) return null;
  const same = stations.find(({ id }) => id === fare[1]);
  if (same === undefined) return null;
  const query = new URLSearchParams(search);
  query.set("from", same.id);
  query.set("to", same.id);
  return `/fare?${query.toString()}`;
}
