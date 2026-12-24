import { StrictMode, useEffect } from "react";
import type { ReactNode } from "react";

import { AppRoutes } from "./AppRoutes";
import { startAfterIdle } from "./deferred-start";
import { ErrorBoundary } from "./error-boundary";

/** Module-level, so the React Compiler adds no cache for it. */
const ONCE: [] = [];

const tree = (
  <StrictMode>
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>
  </StrictMode>
);

/**
 * The tree, and the start of the start-up chunk (telemetry and the offline worker) once React has committed the
 * shell. The worker's prompt writes into the shell's toast region; written while React still adopts the prerendered
 * markup, it would make hydration fail. Outside `StrictMode`, so it runs once.
 */
function App(): ReactNode {
  useEffect(startAfterIdle, ONCE);
  return tree;
}

/** The app's React tree: rendered or hydrated by `main.tsx`, and prerendered by `prerender.tsx`. */
export const app = <App />;
