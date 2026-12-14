import type { Metric } from "web-vitals";

/**
 * Real-user Core Web Vitals (LCP, INP, CLS; METRO-44, ADR-0019): the entry's part, which schedules the work and
 * registers the observers. Turning a metric into a payload and sending it is `vitals-report.ts`, a lazy chunk
 * loaded beside the library (planning#185), so the first visit carries neither. Nothing here reads
 * `window.location`, `document.referrer`, a query string or a position.
 */
type Report = (metric: Metric) => void;
export type Observer = (report: Report) => void;
export type LoadObservers = () => Promise<readonly Observer[]>;
export type LoadReport = () => Promise<Report>;
export type Schedule = (task: () => void) => void;

/**
 * The library is a dynamic import, so it is its own chunk and stays out of the first-visit set (METRO-104,
 * ADR-0020). The observers read buffered performance entries, so registering after load still sees the
 * paint and layout-shift history.
 */
export const loadObservers: LoadObservers = async () => {
  const { onCLS, onINP, onLCP } = await import("web-vitals");
  return [onCLS, onINP, onLCP];
};

/** The sender, from its own lazy chunk (a deferred shell root, ADR-0029). */
export const loadReport: LoadReport = async () => (await import("./vitals-report")).reporter();

/** Longest wait for an idle period before the task runs anyway. */
const IDLE_TIMEOUT_MS = 1000;
/** Where `requestIdleCallback` is missing (Safari), a timer stands in. */
const FALLBACK_DELAY_MS = 1000;

/**
 * Runs `task` once the page has loaded and the browser is idle, so the chunk never competes with the first paint. A
 * page that is offline by then waits for the connection: the task's chunks cannot be fetched, and WebKit logs each
 * failed fetch as a console error (planning#245).
 */
export const afterIdle: Schedule = (task) => {
  const run = (): void => {
    if (navigator.onLine) task();
    else addEventListener("online", task, { once: true });
  };
  const idle = (): void => {
    if (typeof requestIdleCallback === "function")
      requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
    else setTimeout(run, FALLBACK_DELAY_MS);
  };
  if (document.readyState === "complete") idle();
  else addEventListener("load", idle, { once: true });
};

/**
 * Registers the three observers once the page is idle. Off unless `enabled` (production builds only), so
 * unit tests and the dev server send nothing; tests inject the loaders and the scheduler. The sender's chunk is
 * fetched beside the library, and the observers register as soon as the library is in, as before: they never wait
 * for the sender, and a metric reported first is passed on once the sender arrives. A failed chunk load (offline,
 * 404) or registration is dropped without a log: a lost sample is acceptable, the error text can carry a URL, and
 * the page must never break.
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
