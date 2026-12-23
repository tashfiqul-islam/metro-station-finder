import { expect, test } from "vitest";

import { leanConnection } from "./lean";

test("planning#353 Data Saver or a 2G connection keeps the map from loading on open; anything else loads it", () => {
  expect(leanConnection({ saveData: true, effectiveType: "4g" })).toBe(true);
  expect(leanConnection({ saveData: false, effectiveType: "2g" })).toBe(true);
  expect(leanConnection({ effectiveType: "slow-2g" })).toBe(true);
  expect(leanConnection({ saveData: false, effectiveType: "3g" })).toBe(false);
  expect(leanConnection({ saveData: "yes", effectiveType: 2 })).toBe(false);
  expect(leanConnection({})).toBe(false);
  expect(leanConnection(null)).toBe(false);
  // The default reads the browser's own: happy-dom, like Firefox and Safari, has no Network Information API.
  expect(leanConnection()).toBe(false);
});
