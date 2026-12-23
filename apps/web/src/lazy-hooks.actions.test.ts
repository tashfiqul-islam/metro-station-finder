import { afterAll, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../test-support/lazy";

// A fresh module graph, as the entry has it before the route table chunk runs: the web tests' setup fills the actions
// of the graph it loaded, not this one.
beforeAll(async () => {
  await preloadLazy(
    () => import("./lazy-hooks"),
    () => import("./shell/AppShell"),
  );
}, COLD_GRAPH_MS);
afterAll(() => {
  onbeforeunload = null;
});

test("planning#366 the route table's hooks fill the actions of navigate, the sheet and the theme button", async () => {
  vi.resetModules();
  const [{ historyActions, navigate }, { sheetActions }, { themeActions }] = await Promise.all([
    import("./navigation"),
    import("./shell/AppShell"),
    import("./theme/ThemeToggle"),
  ]);
  // The entry alone carries none of them, and navigating before the route table is a visible error.
  expect(historyActions.go).toBeUndefined();
  expect(Object.keys(sheetActions)).toEqual([]);
  expect(Object.keys(themeActions)).toEqual([]);
  expect(() => navigate("/")).toThrow("navigate() before the route table");

  const { startLazyHooks } = await import("./lazy-hooks");
  startLazyHooks();
  expect(historyActions.go).toBeTypeOf("function");
  expect(new Set(Object.keys(sheetActions))).toEqual(
    new Set([
      "down",
      "finish",
      "focus",
      "key",
      "larger",
      "mount",
      "move",
      "scroll",
      "settle",
      "settled",
      "smaller",
      "tap",
    ]),
  );
  expect(new Set(Object.keys(themeActions))).toEqual(new Set(["change", "watch"]));
});
