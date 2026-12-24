import { act, configure, getConfig } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach } from "vitest";

import { startNavigate } from "./src/navigate";
import { startSheetActions } from "./src/shell/sheet-actions";
import { startThemeActions } from "./src/theme/theme-actions";
import {
  assertNoLateConsoleError,
  guardConsoleError,
  setLateAside,
  settleAndAssert,
} from "./test-support/console-guard";

// In the app the route table chunk fills the actions of `navigate`, the sheet and the theme button before React draws
// a built page; a test that draws one of them on its own gets them the same way.
startNavigate();
startSheetActions();
startThemeActions();

// Every web test renders with React's act environment on, so an update outside act fails it (console guard).
Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);

// Every web test fails on an undeclared console.error. Registered first, so with the default `sequence.hooks:
// "stack"` the checks run after the test file's own afterEach and afterAll (its unmounts).
let restoreConsole: () => void;
beforeAll(() => {
  restoreConsole = guardConsoleError();
});
beforeEach(setLateAside);
afterEach(settleAndAssert);
afterAll(() => {
  try {
    assertNoLateConsoleError();
  } finally {
    restoreConsole();
  }
});

type Wrapper = (callback: () => Promise<unknown>) => Promise<unknown>;

/**
 * Makes `findBy*` and `waitFor` return only after React has flushed the effects its DOM change scheduled.
 *
 * Testing Library drains after an async query with `setTimeout(0)`, and React runs passive effects (a focus move,
 * say) in a Scheduler macrotask. Which of the two runs first depends on timer resolution and load. An empty `act`
 * flushes the pending effects deterministically; it waits on no clock and changes no assertion.
 */
const previous = getConfig();
const wrapped: Wrapper = async (callback) => {
  const result: unknown = await previous.asyncWrapper(callback);
  await act(async () => null);
  return result;
};
configure({ asyncWrapper: wrapped });
