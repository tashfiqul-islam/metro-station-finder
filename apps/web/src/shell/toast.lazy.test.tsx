import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { AppShell } from "./AppShell";
import { useToast } from "./toast";
import type { ToastApi } from "./toast";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#185 the first toast is spoken at once and drawn when its lazy chunk arrives, silently meanwhile", async () => {
  const held: { current: ToastApi | null } = { current: null };
  function Probe(): null {
    const api = useToast();
    useEffect(() => {
      held.current = api;
    });
    return null;
  }
  const { container } = render(
    <AppShell>
      <Probe />
    </AppShell>,
  );
  const region = container.querySelector("section.toast-region");
  act(() => held.current?.show({ text: "Saved" }));
  expect(container.querySelector("output.toast-live")?.textContent).toBe("Saved");
  // No pending text of its own: the region stays empty until the chunk is in.
  expect(region?.childElementCount).toBe(0);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(region?.querySelector(".toast")?.textContent).toContain("Saved");
  expect(region?.querySelector(".toast__text")?.getAttribute("aria-hidden")).toBe("true");
});
