import { act, cleanup, render } from "@testing-library/react";
import { useEffect } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { AppShell } from "./AppShell";
import type { ToastApi } from "./toast";
import { useToast } from "./use-toast";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#185 a first toast, ok or error, is announced at once and drawn when its lazy chunk arrives, announced exactly once", async () => {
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
  const polite = container.querySelector(".app > output");
  const assertive = container.querySelector(".app > [aria-live=assertive]");
  act(() => held.current?.show({ text: "Saved" }));
  expect(polite?.textContent).toBe("Saved");
  // No pending text of its own: the region stays empty until the chunk is in.
  expect(region?.childElementCount).toBe(0);
  // An error toast before the chunk has arrived is announced assertively all the same.
  act(() => held.current?.show({ text: "Could not save", tone: "error" }));
  expect(assertive?.textContent).toBe("Could not save");
  expect(polite?.textContent).toBe("");
  expect(region?.childElementCount).toBe(0);
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(region?.querySelector(".toast")?.textContent).toContain("Could not save");
  // Once drawn it is still announced once: the visible copy is hidden from assistive technology.
  expect(region?.querySelector(".toast__text")?.getAttribute("aria-hidden")).toBe("true");
  const live = [...container.querySelectorAll("output, [aria-live], [role=alert], [role=status]")];
  expect(live.filter((node) => node.textContent.includes("Could not save"))).toEqual([assertive]);
  expect(assertive?.textContent).toBe("Could not save");
});
