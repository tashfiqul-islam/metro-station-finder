import { baselineDataset, findFare } from "@metro/core";
import type { Station } from "@metro/core";
import { renderToString } from "react-dom/server";

import { app } from "./app";
import { loadRouteTable, startRouteTable } from "./AppRoutes";
import { fareCopy } from "./features/fare/copy";
import { stationCopy } from "./features/station/copy";
import { fareHref, stationHref } from "./features/station/href";
import { matchRoute } from "./navigation";
import { shellCopy } from "./shell/copy";

/** What the build writes for the prerendered page at the document's path (planning#244, planning#300). */
export interface Prerendered {
  /** The markup of `app` at this path once the route table and its screen are in: the content of `#root`. */
  readonly html: string;
  /**
   * The page's document title, then the brand (planning#348 m4): the route's, the station's name on a station's page
   * (planning#305), or the pair on a fare pair's page.
   */
  readonly title: string;
  /** The page's description: the meta description, `og:description` and `twitter:description` (planning#348 m4). */
  readonly description: string;
  /**
   * The paths of every page but `/`, each prerendered to a page of its own (`scripts/build/prerender.ts`): every
   * other route, then each station's page, `/station/<id>` (planning#305), then each fare pair's page,
   * `/fare/<from>/<to>` (planning#306).
   */
  readonly paths: readonly string[];
}

/**
 * Each page's description (planning#348 m4). Build-time text only: it is written into the page's head and never
 * reaches the app's scripts. Fixed text and the dataset's names and fares, never user input.
 */
const HOME_DESCRIPTION = "Find the nearest Dhaka MRT Line 6 station and see the fare.";
const ROUTE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  "/fare": "See the fare between any two Dhaka MRT Line 6 stations and the stations on the trip.",
  "/line": "Every Dhaka MRT Line 6 station in order, from Uttara North to Motijheel.",
  "/settings":
    "Choose the theme and walking pace, and clear the recent stations, of Metro Station Finder.",
  "/station":
    "Each Dhaka MRT Line 6 station: the fares from it, the stations next to it and directions.",
  "/terms":
    "The terms and privacy of Metro Station Finder: the Google Maps notice, what goes to Google and what stays on your device.",
};
const DESCRIPTION = {
  station: (name: string): string =>
    `${name} station on Dhaka MRT Line 6: the fares from here, the stations next to it and directions.`,
};

/** A fare pair's description: the fare from the bundled table, or none when the table has no fare for it. */
function pairDescription(from: Station, to: Station): string {
  const fare = findFare(baselineDataset.fares, from.id, to.id);
  const amount = fare.kind === "fare" ? ` is ${fare.fare.amount} taka` : "";
  return `The Dhaka MRT Line 6 single-journey fare from ${from.name} to ${to.name}${amount}, with the stations on the trip.`;
}

/**
 * The build's prerender of one page (planning#244, planning#300, ADR-0037). Runs at build time on a document at the
 * page's path. It waits for the route table and the route's screen, as `main.tsx` does before it hydrates, so both
 * draw the same tree. Throws when either could not be loaded: the build must not ship a page that hydration would
 * replace.
 */
export async function prerender(): Promise<Prerendered> {
  const table = await loadRouteTable();
  if (table === null || !(await startRouteTable()))
    throw new Error("The prerender could not load the route table or the screen");
  const { stations } = baselineDataset;
  const { pathname } = location;
  const station = stations.find(({ id }) => stationHref(id) === pathname);
  const pair = stations
    .flatMap((from) => stations.map((to) => [from, to] as const))
    .find(([from, to]) => from !== to && fareHref({ from: from.id, to: to.id }) === pathname);
  const route = matchRoute(table.routes, pathname);
  const title =
    station !== undefined
      ? stationCopy.pageTitle(station.name)
      : pair !== undefined
        ? fareCopy.pairTitle(pair[0].name, pair[1].name)
        : route.title;
  return {
    html: renderToString(app),
    title: shellCopy.documentTitle(title),
    description:
      station !== undefined
        ? DESCRIPTION.station(station.name)
        : pair !== undefined
          ? pairDescription(pair[0], pair[1])
          : (ROUTE_DESCRIPTIONS[route.path] ?? HOME_DESCRIPTION),
    paths: [
      ...table.routes.flatMap(({ path }) => (path === "/" ? [] : [path])),
      ...stations.map(({ id }) => stationHref(id)),
      // planning#306: every ordered pair of two stations, so a shared fare link paints its fare.
      ...stations.flatMap((from) =>
        stations.flatMap((to) => (to === from ? [] : [fareHref({ from: from.id, to: to.id })])),
      ),
    ],
  };
}
