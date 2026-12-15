import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { lazyCopy, lazyFeature } from "./lazy-feature";
import { startLazyHooks } from "./lazy-hooks";
import { rootErrorOptions } from "./report-error";

/** What the root callbacks log (`report-error.ts`): a fixed label and a class name. */
const REPORTED = /^Render error: /u;

/**
 * planning#268, in its own file: the leave it records is module state, and every other test needs a page that has not
 * left.
 */

function Feature() {
  return <p>Loaded</p>;
}

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

const failure = () => container.querySelector("section");

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  startLazyHooks();
});
beforeEach(() => {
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

/** A lazy feature whose load the test rejects when it chooses. */
function failingLater() {
  const gate = { fail: (_error: unknown): void => {} };
  const Lazy = lazyFeature<object>(
    () =>
      new Promise<{ default: typeof Feature }>((_resolve, reject) => {
        gate.fail = reject;
      }),
  );
  return { Lazy, gate };
}

test("planning#268 a load cut short as the page leaves stays pending and reports nothing; it fails once the page is still alive 3 s after beforeunload", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  try {
    const { Lazy, gate } = failingLater();
    await act(async () => {
      root.render(<Lazy />);
    });
    // A reload: `beforeunload`, then WebKit cancels the stylesheet in flight and Vite rejects with a plain Error.
    window.dispatchEvent(new Event("beforeunload"));
    await act(async () => {
      gate.fail(new Error("Unable to preload CSS"));
      await vi.advanceTimersByTimeAsync(2999);
    });
    expect(failure()).toBeNull();
    expect(container.querySelector("output")?.textContent).toBe(lazyCopy.loading);
    // Still here 3 s after `beforeunload`: the navigation never committed (Stop, a 204, a download), so it shows.
    allowConsoleError(REPORTED);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(failure()?.textContent).toContain(lazyCopy.failed);
    // The page stayed: a later failure, with no new leave, shows at once.
    await act(async () => {
      root.render(<p />);
    });
    const later = failingLater();
    await act(async () => {
      root.render(<later.Lazy />);
    });
    await act(async () => {
      later.gate.fail(new Error("offline"));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(failure()?.textContent).toContain(lazyCopy.failed);
  } finally {
    vi.useRealTimers();
  }
});
