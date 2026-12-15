import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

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

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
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
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-58 renders children when nothing throws", async () => {
  shouldThrow = false;
  await mount();
  expect(container.textContent).toBe("Recovered content");
  expect(alert()).toBeNull();
});

test("METRO-58 shows a named alert with a retry button and focuses the alert", async () => {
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

test("METRO-58 the fallback does not echo the error message, coordinates or URL", async () => {
  allowConsoleError(REPORTED);
  await mount();
  const text = container.textContent ?? "";
  expect(text).not.toContain("23.81");
  expect(text).not.toContain("example.test");
  expect(text).not.toContain("lat=");
});

test("METRO-58 the report logs only the error class, never the message", async () => {
  const errors = allowConsoleError(REPORTED);
  await mount();
  expect(errors).toContainEqual(["Render error: TypeError"]);
  const logged = JSON.stringify(errors);
  expect(logged).not.toContain("23.81");
  expect(logged).not.toContain("example.test");
  expect(logged).not.toContain("lat=");
});

test("METRO-58 retry re-renders the children and can recover", async () => {
  allowConsoleError(REPORTED);
  await mount();
  shouldThrow = false;
  await act(async () => {
    retryButton()?.click();
  });
  expect(container.textContent).toBe("Recovered content");
  expect(alert()).toBeNull();
});

test("METRO-58 retry shows the fallback again when the child still throws", async () => {
  allowConsoleError(REPORTED);
  await mount();
  await act(async () => {
    retryButton()?.click();
  });
  expect(alert()).not.toBeNull();
  expect(document.activeElement).toBe(alert());
});

test("METRO-58 an uncaught and a recoverable error are reported the same safe way", () => {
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
