import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./styles/index.css";

import { AppRoutes, startRouteTable } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { rootErrorOptions } from "./report-error";
import { startServiceWorker } from "./sw/start";
import { startVitals } from "./vitals";

startRouteTable(); // planning#207: the route table and the first screen start loading now, before the first render

const root = document.getElementById("root");
if (!root) throw new Error("Missing application root");

createRoot(root, rootErrorOptions).render(
  <StrictMode>
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>
  </StrictMode>,
);

startVitals(); // production builds only; see vitals.ts
startServiceWorker(); // production builds only, after load and idle; see sw/start.ts
