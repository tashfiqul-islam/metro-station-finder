import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import {
  allowConsoleError,
  assertNoLateConsoleError,
  assertNoUnexpectedConsoleError,
  setLateAside,
  settleAndAssert,
} from "../test-support/console-guard";
import { MapBoundary } from "./shell/map/MapBoundary";

// planning#237: `vitest.setup.ts` runs the guard around every web test. Most tests here call its checks
// themselves, to prove what they catch; the `test.fails` case proves the setup file really runs them.

function Broken(): never {
  throw new TypeError("broken on purpose");
}

const renderBroken = (): void => {
  render(
    <MapBoundary>
      <Broken />
    </MapBoundary>,
  );
};

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#237 AC2 an error a boundary caught without the test declaring it fails the test", () => {
  renderBroken();
  // The boundary contained it: without the guard this test would pass.
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(assertNoUnexpectedConsoleError).toThrow("1 unexpected console.error");
});

// Fails only through the `afterEach` that vitest.setup.ts registers: without that registration it passes, and
// `test.fails` turns the pass into a failure.
test.fails("planning#237 the setup file's afterEach fails a test that logs an undeclared error", () => {
  renderBroken();
  expect(screen.getByRole("alert")).toBeTruthy();
});

test("planning#237 a declared error passes, is kept for the test, and stays out of the output", () => {
  const calls = allowConsoleError("TypeError: broken on purpose");
  renderBroken();
  expect(calls).toHaveLength(1);
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});

test("planning#237 a declaration lets through only the calls it matches", () => {
  allowConsoleError(/^Render error: /u);
  console.error("Render error: TypeError");
  console.error("something else");
  expect(assertNoUnexpectedConsoleError).toThrow("1 unexpected console.error");
});

test("planning#237 a declared error that never arrives fails the test", () => {
  allowConsoleError("Render error: ");
  expect(assertNoUnexpectedConsoleError).toThrow(
    "expected console.error never arrived: Render error: ",
  );
});

test("planning#237 the declaration lasts one test: the next error fails again", () => {
  allowConsoleError("first");
  console.error("first");
  assertNoUnexpectedConsoleError();
  console.error("first");
  expect(assertNoUnexpectedConsoleError).toThrow("1 unexpected console.error");
});

test("planning#237 an error from work still pending when the test body ends is charged to that test", async () => {
  setTimeout(() => {
    console.error("late");
  }, 0);
  await expect(settleAndAssert()).rejects.toThrow("1 unexpected console.error");
});

test("planning#237 an error logged after a test's check fails the file, not the next test", () => {
  console.error("between tests");
  setLateAside();
  expect(assertNoUnexpectedConsoleError).not.toThrow();
  expect(assertNoLateConsoleError).toThrow("1 console.error call(s) after a test had ended");
  expect(assertNoLateConsoleError).not.toThrow();
});
