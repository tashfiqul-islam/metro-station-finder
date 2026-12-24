import { afterEach, expect, test, vi } from "vitest";

import { afterIdle } from "./idle";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("a task waits for the load event when the page is still loading, then uses requestIdleCallback", () => {
  vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  const idle = vi.fn<typeof requestIdleCallback>();
  vi.stubGlobal("requestIdleCallback", idle);
  const task = vi.fn<() => void>();
  afterIdle(task);
  expect(idle).not.toHaveBeenCalled();
  dispatchEvent(new Event("load"));
  expect(idle).toHaveBeenCalledWith(expect.any(Function), { timeout: 1000 });
  idle.mock.calls[0]?.[0]({ didTimeout: false, timeRemaining: () => 0 });
  expect(task).toHaveBeenCalledTimes(1);
});

test("a task on a page that is offline when idle waits for the connection", () => {
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  const idle = vi.fn<typeof requestIdleCallback>();
  vi.stubGlobal("requestIdleCallback", idle);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const task = vi.fn<() => void>();
  afterIdle(task);
  idle.mock.calls[0]?.[0]({ didTimeout: false, timeRemaining: () => 0 });
  expect(task).not.toHaveBeenCalled();
  dispatchEvent(new Event("online"));
  expect(task).toHaveBeenCalledTimes(1);
  dispatchEvent(new Event("online"));
  expect(task).toHaveBeenCalledTimes(1);
});

test("on a loaded page with no requestIdleCallback a task runs after a 1 s timer", () => {
  vi.useFakeTimers();
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  vi.stubGlobal("requestIdleCallback", null);
  const task = vi.fn<() => void>();
  afterIdle(task);
  vi.advanceTimersByTime(999);
  expect(task).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(task).toHaveBeenCalledTimes(1);
});

test("a loaded page asks for an idle callback at once", () => {
  vi.spyOn(document, "readyState", "get").mockReturnValue("complete");
  const idle = vi.fn<typeof requestIdleCallback>();
  vi.stubGlobal("requestIdleCallback", idle);
  afterIdle(vi.fn());
  expect(idle).toHaveBeenCalledTimes(1);
});
