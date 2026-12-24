import type { Schedule } from "../idle";

export type LoadRegistration = () => Promise<{ registerWorker: () => Promise<void> }>;

/**
 * Registers the offline shell worker when `schedule` runs its task, in a lazy chunk. Production builds only:
 * the dev server has no `sw.js`. A failure (no support, blocked, offline) is dropped without a log: the app works
 * without it, and the error text can carry a URL.
 */
export function startServiceWorker(
  enabled: boolean,
  schedule: Schedule,
  load: LoadRegistration = () => import("./register"),
): void {
  if (!enabled) return;
  schedule(() => {
    load()
      .then(async ({ registerWorker }) => registerWorker())
      .catch(() => null);
  });
}
