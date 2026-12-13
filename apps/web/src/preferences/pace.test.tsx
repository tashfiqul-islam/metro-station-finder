import { act, cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import type * as PaceModule from "./pace";

/** The pace module keeps this page's choice in memory, so every test loads a fresh copy of it. */
async function fresh(): Promise<typeof PaceModule> {
  vi.resetModules();
  return import("./pace");
}

const blockStorage = () =>
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });

/**
 * Full storage: reads give `saved`, every write throws. The page reaches it through the `localStorage` getter (a spy
 * on `Storage.prototype.setItem` does not reach happy-dom's store, so it would prove nothing).
 */
function fullStorage(saved: Record<string, string> = {}) {
  const setItem = vi.fn<Storage["setItem"]>(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const store: Storage = {
    length: 0,
    key: () => null,
    clear: () => {},
    getItem: (key) => saved[key] ?? null,
    setItem,
    removeItem: () => {},
  };
  const getter = vi.spyOn(window, "localStorage", "get").mockReturnValue(store);
  return { setItem, restore: () => getter.mockRestore() };
}

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#193 AC3 the pace is kept under the versioned key msf:v1:pace", async () => {
  const { PACE_KEY } = await fresh();
  expect(PACE_KEY).toBe("msf:v1:pace");
});

test("planning#193 AC3 a fresh profile reads Normal; a saved Slower is read back after a reload", async () => {
  const first = await fresh();
  expect(first.readPace()).toBe("normal");
  first.setPace("slower");
  expect(localStorage.getItem(first.PACE_KEY)).toBe("slower");
  // A reload: a new page with an empty memory reads the saved value.
  const reloaded = await fresh();
  expect(reloaded.readPace()).toBe("slower");
});

test("planning#193 AC3 a stored value outside the two reads as Normal", async () => {
  const { PACE_KEY, readPace } = await fresh();
  for (const value of ["fast", "Slower", "", "1.6"]) {
    localStorage.setItem(PACE_KEY, value);
    expect(readPace(), value).toBe("normal");
  }
});

test("planning#193 AC5 with blocked storage a choice still holds for this page and nothing throws", async () => {
  const blocked = blockStorage();
  // Restored here as well as by afterEach: under some seeds Vitest 5 left the spy in place for the next test.
  try {
    const { readPace, setPace } = await fresh();
    expect(readPace()).toBe("normal");
    expect(() => setPace("slower")).not.toThrow();
    expect(readPace()).toBe("slower");
  } finally {
    blocked.mockRestore();
  }
});

test("planning#193 AC5 with full storage a choice still holds for this page and nothing throws", async () => {
  const full = fullStorage();
  // Restored here as well as by afterEach: under some seeds Vitest 5 left the spy in place for the next test.
  try {
    const { readPace, setPace } = await fresh();
    expect(() => setPace("slower")).not.toThrow();
    expect(readPace()).toBe("slower");
    expect(full.setItem).toHaveBeenCalledWith("msf:v1:pace", "slower");
  } finally {
    full.restore();
  }
});

test("planning#193 usePace re-renders every reader when the pace changes, and stops after unmount", async () => {
  const { setPace, usePace } = await fresh();
  let renders = 0;
  function Reader() {
    renders += 1;
    return <p>{usePace()}</p>;
  }
  const { unmount } = render(<Reader />);
  expect(screen.getByText("normal")).toBeTruthy();
  await act(async () => {
    setPace("slower");
  });
  expect(screen.getByText("slower")).toBeTruthy();
  unmount();
  const before = renders;
  setPace("normal");
  expect(renders).toBe(before);
});
