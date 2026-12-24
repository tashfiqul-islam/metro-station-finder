import { createRoot, hydrateRoot } from "react-dom/client";

import "./styles/index.css";

import { openMaps } from "./adapters/maps/open";
import { app } from "./app";
import { loadRouteTable, startRouteTable } from "./AppRoutes";
import { matchRoute } from "./navigation";
import { rootErrorOptions } from "./report-error";

// The route table and the first screen start loading now, before the first render.
const first = startRouteTable();
// So does Google's map, on a page that loads it when the app opens.
void loadRouteTable().then((table) =>
  table
    ? openMaps(() => matchRoute(table.routes, location.pathname).mapLoadsGoogle === true)
    : undefined,
);

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

// Every route's page arrives prerendered, as its screen draws with no query. React adopts that markup once the table
// and the first screen are in, so the painted nodes stay. Every other case renders afresh, once they are in, so the
// first commit draws the screen straight over the painted page: a query, which draws other content; a table or screen
// that could not load; an empty root (the dev server); and a page served for another URL, which the build's
// `data-page` stamp tells (the SPA page at an unknown path, or a station path the line lacks).
void first.then((screen) =>
  root.firstChild && screen && root.dataset["page"] === location.pathname + location.search
    ? hydrateRoot(root, app, rootErrorOptions)
    : createRoot(root, rootErrorOptions).render(app),
);
// Telemetry and the offline worker start from the app tree once React has committed the shell (`app.tsx`).
