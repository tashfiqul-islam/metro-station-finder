import { act, cleanup, render, screen, within } from "@testing-library/react";
import { useEffect } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { allowConsoleError } from "../../test-support/console-guard";
import { stubMatchMedia } from "../../test-support/match-media";
import { AppShell } from "./AppShell";
import type { ToastApi } from "./toast";
import { useToast } from "./use-toast";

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

test("planning#185 a toast whose chunk fails is still spoken, and the region shows the fixed failure, unspoken, taking no focus", async () => {
  allowConsoleError("error when mocking a module");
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
  // Shown, but not spoken: the toast's own text is what the shell announces (planning#185 review).
  expect(failure.closest("output, [role=status], [role=alert], [aria-live]")).toBeNull();
  expect(within(region).queryByRole("status")).toBeNull();
  expect(within(region).getByRole("button", { name: "Reload the page" })).toBeTruthy();
  expect(document.activeElement).toBe(heading);
  // The shell is still there; the root fallback did not replace it.
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

const FAILED = "This part of the page could not be loaded. Reload the page to try again.";

/** Every text the live regions in `root` hold now, but the sheet's own snap status. */
const spoken = (root: HTMLElement): string[] =>
  [...root.querySelectorAll("output, [role=status], [role=alert], [aria-live]")]
    .filter((node) => node.closest(".panel__handle") === null)
    .map((node) => node.textContent)
    .filter((text) => text !== "");

test("planning#185 after a failed chunk each toast announces only its own text, and each clears on its own time", async () => {
  allowConsoleError("error when mocking a module");
  stubMatchMedia(() => false);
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
  // A task later (when a spoken failure would get its text), the only announcement is the toast's own.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(assertive?.textContent).toBe("Could not save");
  expect(within(region).getByText(FAILED)).toBeTruthy();
  expect(spoken(container)).toEqual(["Could not save"]);
  expect(within(region).getByRole("button", { name: "Reload the page" })).toBeTruthy();
  // The view never drew it, so the provider's fallback ends it at 4 s, with no leaving phase.
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3999);
  });
  expect(region.childElementCount).toBe(0);
  expect(assertive?.textContent).toBe("");
  // A later toast shows the failure only while it is on screen, then clears the same way.
  await act(async () => {
    held.current?.show({ text: "Saved" });
    await vi.dynamicImportSettled();
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(region.childElementCount).toBe(1);
  expect(spoken(container)).toEqual(["Saved"]);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(3999);
  });
  expect(region.childElementCount).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
