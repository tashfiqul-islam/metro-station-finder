import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { ErrorBoundary } from "./error-boundary";
import { rootErrorOptions } from "./report-error";

/** What the root callbacks log (`report-error.ts`): a fixed label and a class name. */
const REPORTED = /^(Render|Recoverable) error: /u;

const LEAK = "lat=23.81 lng=90.41 https://example.test/stations?lat=23.81&lng=90.41";
let shouldThrow = true;
function Bomb() {
  if (shouldThrow) throw new TypeError(LEAK);
  return <p>Recovered content</p>;
}

type Root = ReturnType<typeof createRoot>;
let container: HTMLElement;
let root: Root;

async function mount() {
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>,
    );
  });
}
const alert = () => container.querySelector<HTMLElement>('[role="alert"]');
const retryButton = () => container.querySelector("button");

beforeEach(() => {
  shouldThrow = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container, rootErrorOptions);
});
afterEach(async () => {
  await act(async () => {
    root.unmount();
  });
  container.remove();
});

test("renders children when nothing throws", async () => {
  shouldThrow = false;
  await mount();
  expect(container.textContent).toBe("Recovered content");
  expect(alert()).toBeNull();
});

test("shows a named alert with a retry button and focuses the alert", async () => {
  allowConsoleError(REPORTED);
  await mount();
  const region = alert();
  expect(region?.getAttribute("aria-labelledby")).toBe("error-heading");
  expect(container.querySelector("#error-heading")?.textContent).toBe("Something went wrong");
  expect(document.activeElement).toBe(region);
  expect(retryButton()?.textContent).toBe("Try again");
  expect(retryButton()?.getAttribute("type")).toBe("button");
  expect(container.textContent).not.toContain("Recovered content");
});

test("neither the fallback nor the log echoes the error message, coordinates or URL", async () => {
  const errors = allowConsoleError(REPORTED);
  await mount();
  expect(errors).toContainEqual(["Render error: TypeError"]);
  for (const text of [container.textContent, JSON.stringify(errors)])
    for (const fragment of ["23.81", "example.test", "lat="]) expect(text).not.toContain(fragment);
});

test("retry re-renders the children and can recover", async () => {
  allowConsoleError(REPORTED);
  await mount();
  shouldThrow = false;
  await act(async () => {
    retryButton()?.click();
  });
  expect(container.textContent).toBe("Recovered content");
  expect(alert()).toBeNull();
});

test("retry shows the fallback again when the child still throws", async () => {
  allowConsoleError(REPORTED);
  await mount();
  await act(async () => {
    retryButton()?.click();
  });
  expect(alert()).not.toBeNull();
  expect(document.activeElement).toBe(alert());
});

test("an uncaught and a recoverable error are reported the same safe way", () => {
  const errors = allowConsoleError(REPORTED);
  const info = { componentStack: "in Bomb" };
  rootErrorOptions.onUncaughtError?.(new RangeError(LEAK), info);
  rootErrorOptions.onRecoverableError?.(new Error(LEAK), info);
  const logged = JSON.stringify(errors);
  expect(logged).toContain("Render error: RangeError");
  expect(logged).toContain("Recoverable error: Error");
  expect(logged).not.toContain("Render error: Error");
  expect(logged).not.toContain("23.81");
  expect(logged).not.toContain("in Bomb");
});
