import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { allowConsoleError, assertNoUnexpectedConsoleError } from "../test-support/console-guard";
import { MapBoundary } from "./shell/map/MapBoundary";

// planning#237: `vitest.setup.ts` runs `assertNoUnexpectedConsoleError` after every web test. These tests call it
// themselves to prove that a render error an error boundary swallowed still fails the test that caused it.

function Broken(): never {
  throw new TypeError("broken on purpose");
}

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#237 AC2 an error a boundary caught without the test declaring it fails the test", () => {
  render(
    <MapBoundary>
      <Broken />
    </MapBoundary>,
  );
  // The boundary contained it: without the guard this test would pass.
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(() => assertNoUnexpectedConsoleError()).toThrow("unexpected console.error");
});

test("planning#237 a test that declares the boundary error passes", () => {
  allowConsoleError();
  render(
    <MapBoundary>
      <Broken />
    </MapBoundary>,
  );
  expect(screen.getByRole("alert")).toBeTruthy();
  expect(() => assertNoUnexpectedConsoleError()).not.toThrow();
});

test("planning#237 the declaration lasts one test: the next error fails again", () => {
  allowConsoleError();
  assertNoUnexpectedConsoleError();
  console.error("an error after the test's declaration was used up");
  expect(() => assertNoUnexpectedConsoleError()).toThrow("unexpected console.error");
});
