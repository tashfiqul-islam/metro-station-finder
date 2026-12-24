import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../../../test-support/lazy";
import { setRoutePaths } from "../../navigation";
import { AppShell } from "../AppShell";
import { PaletteLauncher } from "./PaletteLauncher";

// The trigger's chunk cannot be fetched. It draws nothing, because the shortcut still opens the palette and the
// trigger is only an entry point.
vi.mock("./PaletteTrigger", () => {
  throw new Error("chunk 404 https://example.invalid/assets/PaletteTrigger.js");
});

beforeAll(async () => {
  await preloadLazy(
    () => import("./CommandPalette"),
    () => import("../OfflineChip"),
  );
}, COLD_GRAPH_MS);
afterEach(() => {
  cleanup();
  setRoutePaths([]);
});

test("a trigger chunk that cannot load draws nothing, and Ctrl+K still opens the palette", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  setRoutePaths(["/"]);
  render(
    <AppShell actions={<PaletteLauncher tabs={[]} platform="Win32" />}>
      <h1>Screen</h1>
    </AppShell>,
  );
  const theme = await screen.findByRole("button", { name: /^Theme:/u });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(screen.queryByRole("button", { name: /Search stations and actions/u })).toBeNull();
  expect(document.body.textContent).not.toContain("example.invalid");
  theme.focus();
  await act(async () => {
    fireEvent.keyDown(theme, { key: "k", ctrlKey: true });
  });
  expect(await screen.findByRole("dialog", { name: "Search stations and actions" })).toBeTruthy();
  vi.unstubAllGlobals();
});
