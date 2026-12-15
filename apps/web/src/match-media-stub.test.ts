import { afterEach, expect, test, vi } from "vitest";

import { stubMatchMedia } from "../test-support/match-media";

// planning#237: the shared `matchMedia` stub behaves like the browser's `MediaQueryList`.

afterEach(() => {
  vi.unstubAllGlobals();
});

test("planning#237 the stub answers per query and carries the query as media", () => {
  stubMatchMedia((query) => query.includes("dark"));
  const dark = window.matchMedia("(prefers-color-scheme: dark)");
  expect(dark.matches).toBe(true);
  expect(dark.media).toBe("(prefers-color-scheme: dark)");
  expect(window.matchMedia("(prefers-reduced-motion: reduce)").matches).toBe(false);
});

test("planning#237 a change reaches change listeners, onchange and the legacy listeners, which remove cleanly", () => {
  stubMatchMedia(() => false);
  const list = window.matchMedia("(prefers-color-scheme: dark)");
  const listener = vi.fn<() => void>();
  const handler = vi.fn<() => void>();
  const legacy = vi.fn<() => void>();
  list.addEventListener("change", listener);
  Object.assign(list, { onchange: handler });
  list.addListener(legacy);
  list.dispatchEvent(new Event("change"));
  expect([listener, handler, legacy].map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1]);
  list.removeEventListener("change", listener);
  list.removeListener(legacy);
  Object.assign(list, { onchange: null });
  list.dispatchEvent(new Event("change"));
  expect([listener, handler, legacy].map((spy) => spy.mock.calls.length)).toEqual([1, 1, 1]);
});
