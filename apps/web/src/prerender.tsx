import { baselineDataset } from "@metro/core";
import { renderToString } from "react-dom/server";

import { app } from "./app";
import { loadRouteTable, startRouteTable } from "./AppRoutes";
import { stationCopy } from "./features/station/copy";
import { fareHref, stationHref } from "./features/station/href";
import { matchRoute } from "./navigation";

/** What the build writes for the prerendered page at the document's path (planning#244, planning#300). */
export interface Prerendered {
  /** The markup of `app` at this path once the route table and its screen are in: the content of `#root`. */
  readonly html: string;
  /** The page's document title: the route's, or the station's name on a station's page (planning#305). */
  readonly title: string;
  /**
   * The paths of every page but `/`, each prerendered to a page of its own (`scripts/build/prerender.ts`): every
   * other route, then each station's page, `/station/<id>` (planning#305), then each fare pair's page,
   * `/fare/<from>/<to>` (planning#306).
   */
  readonly paths: readonly string[];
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
  const station = stations.find(({ id }) => stationHref(id) === location.pathname);
  return {
    html: renderToString(app),
    title:
      station === undefined
        ? matchRoute(table.routes, location.pathname).title
        : stationCopy.pageTitle(station.name),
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
