import { beforeEach, expect, test, vi } from "vitest";

import { startup } from "./startup";

const started = vi.hoisted(() => ({
  vitals: vi.fn<(enabled: boolean, ...rest: unknown[]) => void>(),
  worker: vi.fn<(enabled: boolean, schedule: (task: () => void) => void) => void>(),
}));
vi.mock("./vitals", () => ({
  loadObservers: vi.fn<() => Promise<never[]>>(),
  loadReport: vi.fn<() => Promise<() => void>>(),
  startVitals: started.vitals,
}));
vi.mock("./sw/start", () => ({ startServiceWorker: started.worker }));

beforeEach(() => {
  started.vitals.mockClear();
  started.worker.mockClear();
});

test("planning#244 startup starts the vitals and the offline worker at once: its chunk already runs after load and idle", () => {
  startup(true);
  expect(started.vitals).toHaveBeenCalledTimes(1);
  expect(started.worker).toHaveBeenCalledTimes(1);
  expect(started.vitals.mock.calls[0]?.[0]).toBe(true);
  expect(started.worker.mock.calls[0]?.[0]).toBe(true);
  // Each gets a schedule that runs its task now, not another wait for idle.
  const schedule = started.worker.mock.calls[0]?.[1];
  const task = vi.fn<() => void>();
  schedule?.(task);
  expect(task).toHaveBeenCalledTimes(1);
  expect(started.vitals.mock.calls[0]?.[3]).toBe(schedule);
});

test("planning#244 startup is production only by default: under test both are told they are off", () => {
  startup();
  expect(started.vitals.mock.calls[0]?.[0]).toBe(false);
  expect(started.worker.mock.calls[0]?.[0]).toBe(false);
});
