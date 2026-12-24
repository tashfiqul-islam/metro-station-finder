import { baselineDataset, validateDataset } from "@metro/core";
import { expect, test } from "vitest";

// The browser app runs core through its public entry: the workspace link resolves `@metro/core` and its dataset runs
// in the web test environment.
test("web resolves and runs @metro/core through its public entry", () => {
  expect(validateDataset(baselineDataset)).toEqual({ ok: true });
});
