import { StrictMode, useEffect } from "react";

import { AppRoutes } from "./AppRoutes";
import { startAfterIdle } from "./deferred-start";
import { ErrorBoundary } from "./error-boundary";

/**
 * Schedules the start-up chunk (telemetry and the offline worker, `deferred-start.ts`) once React has committed the
 * shell. The worker's prompt writes into the shell's toast region; written while React still adopts the prerendered
 * `/`, it is markup React did not draw, and hydration fails (planning#294). Outside `StrictMode`, so it runs once.
 */
function DeferredStart(): null {
  useEffect(() => {
    startAfterIdle();
  }, []);
  return null;
}

/** The app's React tree: rendered or hydrated by `main.tsx`, and prerendered for `/` by `prerender.tsx` (planning#244). */
export const app = (
  <>
    <StrictMode>
      <ErrorBoundary>
        <AppRoutes />
      </ErrorBoundary>
    </StrictMode>
    <DeferredStart />
  </>
);
