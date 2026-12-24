import type { Metric } from "web-vitals";

import { afterIdle } from "./idle";
import type { Schedule } from "./idle";

/**
 * Real-user Core Web Vitals (LCP, INP, CLS): schedules the work and registers the observers. Turning a metric into a
 * payload and sending it is `vitals-report.ts`, a lazy chunk. Nothing here reads `window.location`,
 * `document.referrer`, a query string or a position.
 */
type Report = (metric: Metric) => void;
export type Observer = (report: Report) => void;
export type LoadObservers = () => Promise<readonly Observer[]>;
export type LoadReport = () => Promise<Report>;

/**
 * The library is a dynamic import, so it is its own chunk. The observers read buffered performance entries, so
 * registering after load still sees the paint and layout-shift history.
 */
export const loadObservers: LoadObservers = async () => {
  const { onCLS, onINP, onLCP } = await import("web-vitals");
  return [onCLS, onINP, onLCP];
};

/** The sender, from its own lazy chunk. */
export const loadReport: LoadReport = async () => (await import("./vitals-report")).reporter();

/**
 * Registers the three observers once the page is idle. Off unless `enabled` (production builds only), so unit tests
 * and the dev server send nothing; tests inject the loaders and the scheduler. The observers never wait for the
 * sender: a metric reported first is passed on once the sender arrives. A failed chunk load or registration is
 * dropped without a log: a lost sample is acceptable, the error text can carry a URL, and the page must never break.
 */
export function startVitals(
  enabled: boolean = import.meta.env.PROD,
  load: LoadObservers = loadObservers,
  loadSender: LoadReport = loadReport,
  schedule: Schedule = afterIdle,
): void {
  if (!enabled) return;
  const register = async (): Promise<void> => {
    const sender = loadSender();
    // A sender chunk that fails before any metric arrives must not surface as an unhandled rejection.
    sender.catch(() => null);
    const report: Report = (metric) => {
      sender.then((send) => send(metric)).catch(() => null);
    };
    for (const observe of await load()) {
      // One failing observer must not skip the others; the error text is never kept or logged.
      try {
        observe(report);
      } catch {
        continue;
      }
    }
  };
  schedule(() => {
    register().catch(() => null);
  });
}
