import { afterIdle } from "./idle";
import type { Schedule } from "./idle";

/** What `startAfterIdle` loads: the start-up chunk. */
export type LoadStartup = () => Promise<{ readonly startup: () => void }>;

/**
 * Loads the start-up chunk (`startup.ts`: real-user vitals and the offline worker) once the page has loaded and is
 * idle, so the first visit carries none of their code. A chunk that cannot be fetched is dropped without a log. Apart
 * from `idle.ts`, which the start-up chunk imports, so there is no import cycle.
 */
export function startAfterIdle(
  schedule: Schedule = afterIdle,
  load: LoadStartup = () => import("./startup"),
): void {
  schedule(() => {
    void load().then(
      ({ startup }) => startup(),
      () => null,
    );
  });
}
