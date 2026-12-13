import { act, cleanup, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { AppShell } from "./AppShell";
import { useToast } from "./toast";
import type { ToastApi } from "./toast";

// The visible toast's chunk cannot be fetched (offline before the worker has cached it, a stale hashed name).
vi.mock("./toast-view", () => {
  throw new Error("chunk 404 https://example.invalid/assets/toast-view.js");
});

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#185 a toast whose chunk fails is still spoken, and the region shows the fixed failure as a polite status that takes no focus", async () => {
  vi.spyOn(console, "error").mockImplementation(vi.fn());
  const held: { current: ToastApi | null } = { current: null };
  function Probe() {
    const api = useToast();
    useEffect(() => {
      held.current = api;
    });
    return <h1>Screen</h1>;
  }
  const { container } = render(
    <AppShell>
      <Probe />
    </AppShell>,
  );
  const heading = screen.getByRole("heading", { level: 1, name: "Screen" });
  heading.tabIndex = -1;
  heading.focus();

  await act(async () => {
    held.current?.show({ text: "Saved" });
    await vi.dynamicImportSettled();
  });
  // The announcement does not wait for the chunk.
  expect(container.querySelector("output.toast-live")?.textContent).toBe("Saved");
  const region = container.querySelector<HTMLElement>("section.toast-region");
  if (region === null) throw new Error("no toast region");
  const failure = await within(region).findByText(
    "This part of the page could not be loaded. Reload the page to try again.",
  );
  expect(within(region).getByRole("status")).toBe(failure);
  expect(within(region).getByRole("button", { name: "Reload the page" })).toBeTruthy();
  expect(document.activeElement).toBe(heading);
  // The shell is still there; the root fallback did not replace it.
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});
