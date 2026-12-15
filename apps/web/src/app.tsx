import { StrictMode } from "react";

import { AppRoutes } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";

/** The app's React tree: rendered or hydrated by `main.tsx`, and prerendered for `/` by `prerender.tsx` (planning#244). */
export const app = (
  <StrictMode>
    <ErrorBoundary>
      <AppRoutes />
    </ErrorBoundary>
  </StrictMode>
);
