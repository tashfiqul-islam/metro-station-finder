export type Schedule = (task: () => void) => void;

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
