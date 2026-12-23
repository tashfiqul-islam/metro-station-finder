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
const FARE_PAGE = /^\/fare\/([^/]+)\/([^/]+)\/?$/u;

/**
 * planning#348 m5, m6: the canonical URL of a station or fare page spelled another way, or null when `path` is already
 * canonical or names no station. A station's page answers to its id, its name or an alias in any case
 * (`/station/Farmgate`, `/station/shahbag`, `/station/bijoy-sarani`); a fare pair's page likewise. The same station
 * twice has no page of its own: it goes to the query form the screen itself writes (`/fare?from=x&to=x`). `path` is
 * the decoded path; only station ids from the dataset ever reach the answer. A canonical page with a trailing slash is
 * left to the assets, as before.
 */
export function canonicalPage(path: string): string | null {
  const station = STATION_PAGE.exec(path);
  if (station !== null) {
    const found = stationNamed(station[1] ?? "");
    if (found === undefined) return null;
    const target = `/station/${found.id}`;
    return found.id === station[1] ? null : target;
  }
  const fare = FARE_PAGE.exec(path);
  if (fare === null) return null;
  const from = stationNamed(fare[1] ?? "");
  const to = stationNamed(fare[2] ?? "");
  if (from === undefined || to === undefined) return null;
  if (from === to) return `/fare?${new URLSearchParams({ from: from.id, to: to.id }).toString()}`;
  return from.id === fare[1] && to.id === fare[2] ? null : `/fare/${from.id}/${to.id}`;
}
