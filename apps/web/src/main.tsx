import { createRoot, hydrateRoot } from "react-dom/client";

import "./styles/index.css";

import { app } from "./app";
import { startRouteTable } from "./AppRoutes";
import { startAfterIdle } from "./deferred-start";
import { rootErrorOptions } from "./report-error";

// planning#207: the route table and the first screen start loading now, before the first render.
const first = startRouteTable();

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

// planning#244 (ADR-0037): `/` arrives prerendered. React adopts that markup once the table and the first screen are
// in, so the painted nodes stay and the first paint stays the LCP. Any other page has an empty root and renders at
// once; a table or screen that could not load renders afresh too, replacing the markup with its failure region.
const render = () => createRoot(root, rootErrorOptions).render(app);
if (root.firstChild)
  void first.then((screen) => (screen ? hydrateRoot(root, app, rootErrorOptions) : render()));
else render();

startAfterIdle(); // telemetry and the offline worker, from their own chunk after load and idle; see deferred-start.ts
