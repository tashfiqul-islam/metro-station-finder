import { renderToString } from "react-dom/server";

import { app } from "./app";
import { loadRouteTable, startRouteTable } from "./AppRoutes";
import { matchRoute } from "./navigation";

/** What the build writes for the prerendered page at the document's path (planning#244, planning#300). */
export interface Prerendered {
  /** The markup of `app` at this path once the route table and its screen are in: the content of `#root`. */
  readonly html: string;
  /** The route's document title, for the page's `<title>`. */
  readonly title: string;
  /** The paths of every route but `/`, each prerendered to a page of its own (`scripts/build/prerender.ts`). */
  readonly paths: readonly string[];
}

/**
 * The build's prerender of one route (planning#244, planning#300, ADR-0037). Runs at build time on a document at the
 * route's path. It waits for the route table and the route's screen, as `main.tsx` does before it hydrates, so both
 * draw the same tree. Throws when either could not be loaded: the build must not ship a page that hydration would
 * replace.
 */
export async function prerender(): Promise<Prerendered> {
  const table = await loadRouteTable();
  if (table === null || !(await startRouteTable()))
    throw new Error("The prerender could not load the route table or the screen");
  return {
    html: renderToString(app),
    title: matchRoute(table.routes, location.pathname).title,
    paths: table.routes.flatMap(({ path }) => (path === "/" ? [] : [path])),
  };
}
