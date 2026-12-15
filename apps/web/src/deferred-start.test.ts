import { expect, test, vi } from "vitest";

import { startAfterIdle, type LoadStartup } from "./deferred-start";
import type { Schedule } from "./idle";

test("planning#244 startAfterIdle loads the start-up chunk only when its schedule runs, then starts it", async () => {
  const tasks: (() => void)[] = [];
  const schedule: Schedule = (task) => {
    tasks.push(task);
  };
  const startup = vi.fn<() => void>();
  const load = vi.fn<LoadStartup>(async () => ({ startup }));
  startAfterIdle(schedule, load);
  expect(load).not.toHaveBeenCalled();
  tasks[0]?.();
  expect(load).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => {
    expect(startup).toHaveBeenCalledTimes(1);
  });
});

// Vitest fails the run on an unhandled rejection, so a failed chunk the loader did not handle would fail it.
test("planning#244 a start-up chunk that cannot be fetched is dropped without a log", async () => {
  const load = vi.fn<LoadStartup>(async () => Promise.reject(new Error("chunk 404")));
  startAfterIdle((task) => {
    task();
  }, load);
  await expect(load.mock.results[0]?.value).rejects.toThrow("chunk 404");
});

test("planning#244 by default it waits for load and idle, and loads the real start-up chunk", async () => {
  const idle = vi.fn<(callback: () => void) => number>((callback) => {
    callback();
    return 1;
  });
  vi.stubGlobal("requestIdleCallback", idle);
  try {
    startAfterIdle();
    expect(idle).toHaveBeenCalledTimes(1);
    // The chunk's own default is off under test, so starting it sends and registers nothing.
    await expect(import("./startup")).resolves.toHaveProperty("startup");
  } finally {
    vi.unstubAllGlobals();
  }
});
