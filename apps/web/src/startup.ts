import type { Schedule } from "./idle";
import { startServiceWorker } from "./sw/start";
import { loadObservers, loadReport, startVitals } from "./vitals";

/** Runs after the first commit, load and idle (`App` in `app.tsx`, through `afterIdle`), so each starts now. */
const now: Schedule = (task) => {
  task();
};

/**
 * Real-user vitals and the offline shell worker, started from a deferred chunk of their own, so the first visit
 * carries none of their code. Each is production only.
 */
export function startup(enabled: boolean = import.meta.env.PROD): void {
  startVitals(enabled, loadObservers, loadReport, now);
  startServiceWorker(enabled, now);
}
