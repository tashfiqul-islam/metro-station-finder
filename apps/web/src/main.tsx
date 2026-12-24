import { createRoot, hydrateRoot } from "react-dom/client";

import "./styles/index.css";

import { openMaps } from "./adapters/maps/open";
import { app } from "./app";
import { loadRouteTable, startRouteTable } from "./AppRoutes";
import { matchRoute } from "./navigation";
import { rootErrorOptions } from "./report-error";

// planning#207: the route table and the first screen start loading now, before the first render.
const first = startRouteTable();
// So does Google's map, on a page that loads it when the app opens.
void loadRouteTable().then((table) =>
  table && matchRoute(table.routes, location.pathname).mapLoadsGoogle ? openMaps() : undefined,
);

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

// planning#244, planning#300 (ADR-0037): every route's page arrives prerendered, as its screen draws with no query.
// React adopts that markup once the table and the first screen are in, so the painted nodes stay and the first paint
// stays the LCP. A query (a fare's stations, a station) draws other content, so that page renders afresh, but only
// once the table and the screen are in: its first commit then draws the screen straight over the painted page, never
// a pending one. A table or screen that could not load renders afresh too, replacing the markup with its failure
// region. An empty root (the dev server) renders afresh once they are in too, so the route table has filled the sheet's
// and the theme button's actions before their effects first run (planning#370). planning#305: the build stamps the
// root with the URL its markup is for (`data-page`), so a page served for another URL renders afresh too: the SPA page
// at an unknown path, or a station path the line lacks.
void first.then((screen) =>
  root.firstChild && screen && root.dataset["page"] === location.pathname + location.search
    ? hydrateRoot(root, app, rootErrorOptions)
    : createRoot(root, rootErrorOptions).render(app),
);
// Telemetry and the offline worker start from the app tree once React has committed the shell (`app.tsx`).
