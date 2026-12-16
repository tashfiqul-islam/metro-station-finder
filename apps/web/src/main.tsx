import { createRoot, hydrateRoot } from "react-dom/client";

import "./styles/index.css";

import { app } from "./app";
import { startRouteTable } from "./AppRoutes";
import { rootErrorOptions } from "./report-error";

// planning#207: the route table and the first screen start loading now, before the first render.
const first = startRouteTable();

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

// planning#244, planning#300 (ADR-0037): every route's page arrives prerendered, as its screen draws with no query.
// React adopts that markup once the table and the first screen are in, so the painted nodes stay and the first paint
// stays the LCP. A query (a fare's stations, a station) draws other content, so that page renders afresh, as does an
// empty root; a table or screen that could not load renders afresh too, replacing the markup with its failure region.
const render = () => createRoot(root, rootErrorOptions).render(app);
if (root.firstChild && location.search === "")
  void first.then((screen) => (screen ? hydrateRoot(root, app, rootErrorOptions) : render()));
else render();
// Telemetry and the offline worker start from the app tree once React has committed the shell (`app.tsx`).
