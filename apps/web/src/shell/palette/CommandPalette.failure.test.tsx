import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { allowConsoleError } from "../../../test-support/console-guard";
import { COLD_GRAPH_MS, preloadLazy } from "../../../test-support/lazy";
import { lazyCopy } from "../../lazy-feature";
import { AppShell } from "../AppShell";
import { PaletteLauncher } from "./PaletteLauncher";

// The palette's chunk cannot be fetched (offline before first use, a stale hashed name). The message carries a URL
// that must never reach the page.
vi.mock("./CommandPalette", () => {
  throw new Error("chunk 404 https://example.invalid/assets/CommandPalette.js");
});

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./PaletteTrigger"),
    () => import("../OfflineChip"),
  );
}, COLD_GRAPH_MS);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#195 a palette chunk that cannot load shows the fixed lazy failure, never the error's message", async () => {
  // React reports the rejected lazy import that the boundary caught; Vitest names a throwing mock factory this way.
  allowConsoleError("error when mocking a module");
  render(
    <AppShell actions={<PaletteLauncher tabs={[]} platform="Win32" />}>
      <h1>Screen</h1>
    </AppShell>,
  );
  const theme = await screen.findByRole("button", { name: /^Theme:/u });
  theme.focus();
  await act(async () => {
    fireEvent.keyDown(theme, { key: "k", ctrlKey: true });
    await vi.dynamicImportSettled();
  });
  expect(await screen.findByText(lazyCopy.failed)).toBeTruthy();
  expect(screen.getByRole("button", { name: lazyCopy.reload })).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.body.textContent).not.toContain("example.invalid");
  expect(document.body.textContent).not.toContain("chunk 404");
  // A secondary failure takes no focus from where the rider was.
  expect(document.activeElement).toBe(theme);
  // planning#335: nothing is held back for a palette that will not come, so Enter reaches the Reload button.
  expect(fireEvent.keyDown(theme, { key: "Enter" })).toBe(true);
  expect(fireEvent.keyDown(theme, { key: "a" })).toBe(true);
  // planning#335 review: React keeps the failed import, so a second opening shows the failure at once and its load
  // never rejects again; the keys still reach the page.
  await act(async () => {
    fireEvent.keyDown(theme, { key: "k", ctrlKey: true });
  });
  expect(screen.queryByText(lazyCopy.failed)).toBeNull();
  const again: boolean[] = [];
  await act(async () => {
    fireEvent.keyDown(theme, { key: "k", ctrlKey: true });
    again.push(fireEvent.keyDown(theme, { key: "Enter" }), fireEvent.keyDown(theme, { key: "b" }));
  });
  expect(again).toEqual([true, true]);
  expect(await screen.findByText(lazyCopy.failed)).toBeTruthy();
});
