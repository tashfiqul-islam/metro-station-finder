import { expect, test } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { describeError, reportError } from "./report-error";

test("describeError keeps only a built-in error name", () => {
  expect(describeError(new TypeError("lat=23.81 lng=90.41"))).toBe("TypeError");
  expect(describeError(new Error("x"))).toBe("Error");
  expect(describeError(new RangeError("x"))).toBe("RangeError");
});

test("describeError never echoes a custom name, a message or a non-error", () => {
  class Leaky extends Error {
    override name = "https://example.test/?lat=23.81&lng=90.41";
  }
  expect(describeError(new Leaky("boom"))).toBe("Error");
  expect(describeError("lat=23.81")).toBe("NonError");
  expect(describeError({ name: "TypeError" })).toBe("NonError");
  expect(describeError(null)).toBe("NonError");
});

test("reportError labels a recoverable error as such and still logs only the class", () => {
  const calls = allowConsoleError("Recoverable error: ");
  reportError(new Error("https://example.test/?lat=23.81"), "Recoverable error");
  expect(calls).toEqual([["Recoverable error: Error"]]);
});

test("reportError logs the safe class and nothing else", () => {
  const calls = allowConsoleError("Render error: ");
  reportError(new Error("https://example.test/?lat=23.81&lng=90.41"));
  expect(calls).toEqual([["Render error: Error"]]);
});
