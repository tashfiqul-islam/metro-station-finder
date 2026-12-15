import { renderToString } from "react-dom/server";

import { app } from "./app";
import { loadRouteTable, startRouteTable } from "./AppRoutes";

/** What the build writes for the prerendered `/` (planning#244, `scripts/build/prerender.ts`). */
export interface Prerendered {
  /** The markup of `app` at `/` once the route table and the home screen are in: the content of `#root`. */
  readonly html: string;
  /** The paths of every other route, each served the unrendered page (a deep link must not paint the home screen). */
  readonly paths: readonly string[];
}

/**
 * The build's prerender of `/` (planning#244, ADR-0037). Runs once at build time on a document at `/`. It waits for
 * the route table and the home screen, as `main.tsx` does before it hydrates, so both draw the same tree. Throws when
 * either could not be loaded: the build must not ship a page that hydration would replace.
 */
export async function prerender(): Promise<Prerendered> {
  const table = await loadRouteTable();
  if (table === null || !(await startRouteTable()))
    throw new Error("The prerender could not load the route table or the home screen");
  return {
    html: renderToString(app),
    paths: table.routes.flatMap(({ path }) => (path === "/" ? [] : [path])),
  };
}
