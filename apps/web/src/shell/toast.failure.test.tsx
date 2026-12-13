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
  expect(container.querySelector(".app > output")?.textContent).toBe("Saved");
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

test("planning#185 after a failed chunk an error toast is still announced assertively, and each toast clears on its own time", async () => {
  vi.spyOn(console, "error").mockImplementation(vi.fn());
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.useFakeTimers();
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
  const region = container.querySelector<HTMLElement>("section.toast-region");
  const assertive = container.querySelector(".app > [aria-live=assertive]");
  if (region === null) throw new Error("no toast region");
  await act(async () => {
    held.current?.show({ text: "Could not save", tone: "error" });
    await vi.dynamicImportSettled();
  });
  expect(assertive?.textContent).toBe("Could not save");
  expect(within(region).getByRole("button", { name: "Reload the page" })).toBeTruthy();
  // The provider keeps the time: 4 s, then the 180 ms leave, and the failure status goes with the toast.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(180);
  });
  expect(region.childElementCount).toBe(0);
  expect(assertive?.textContent).toBe("");
  // A later toast shows the failure only while it is on screen, then clears the same way.
  await act(async () => {
    held.current?.show({ text: "Saved" });
    await vi.dynamicImportSettled();
  });
  expect(region.childElementCount).toBe(1);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(4000);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(180);
  });
  expect(region.childElementCount).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
