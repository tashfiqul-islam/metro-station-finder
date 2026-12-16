import { StrictMode, useEffect } from "react";
import type { ReactNode } from "react";

import { AppRoutes } from "./AppRoutes";
import { startAfterIdle } from "./deferred-start";
import { ErrorBoundary } from "./error-boundary";

/** No dependencies: the effect runs once. Module-level, so the React Compiler adds no cache for it (entry budget). */
const ONCE: [] = [];

const tree = (
  <StrictMode>
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>
  </StrictMode>
);

/**
 * The tree, and the start of the start-up chunk (telemetry and the offline worker, `deferred-start.ts`) once React has
 * committed the shell; `startAfterIdle` takes only defaults and returns nothing, so it is the effect itself. The
 * worker's prompt writes into the shell's toast region; written while React still adopts the prerendered `/`, it is
 * markup React did not draw, and hydration fails (planning#294). Outside `StrictMode`, so it runs once.
 */
function App(): ReactNode {
  useEffect(startAfterIdle, ONCE);
  return tree;
}

/** The app's React tree: rendered or hydrated by `main.tsx`, and prerendered for `/` by `prerender.tsx` (planning#244). */
export const app = <App />;
