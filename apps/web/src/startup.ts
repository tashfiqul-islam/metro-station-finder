import type { Schedule } from "./idle";
import { startServiceWorker } from "./sw/start";
import { loadObservers, loadReport, startVitals } from "./vitals";

/** Runs after the first commit, load and idle (`DeferredStart` in `app.tsx`, through `afterIdle`), so each starts now. */
const now: Schedule = (task) => {
  task();
};

/**
 * Real-user vitals (ADR-0019) and the offline shell worker (ADR-0024), started from a deferred chunk of their own
 * rather than from the entry (planning#244, ADR-0037): the first visit no longer carries their code. Each is still
 * production only.
 */
export function startup(enabled: boolean = import.meta.env.PROD): void {
  startVitals(enabled, loadObservers, loadReport, now);
  startServiceWorker(enabled, now);
}
