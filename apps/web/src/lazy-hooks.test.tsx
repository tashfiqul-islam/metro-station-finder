import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { lazyCopy, lazyFeature } from "./lazy-feature";
import { startLazyHooks } from "./lazy-hooks";
import { rootErrorOptions } from "./report-error";

/** What the root callbacks log (`report-error.ts`): a fixed label and a class name. */
const REPORTED = /^Render error: /u;

function Feature() {
  return <p>Loaded</p>;
}

let container: HTMLElement;
let root: ReturnType<typeof createRoot>;

/** One task inside `act`: a failure while the page is not leaving waits a zero-delay timer. */
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
/** Two animation frames inside `act`: the applied-sheet check runs once per frame. */
const frames = () =>
  act(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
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

test("planning#268 a load that fails while the page is not leaving fails at once", async () => {
  allowConsoleError(REPORTED);
  const Lazy = lazyFeature<object>(() => Promise.reject(new Error("offline")));
  await act(async () => {
    root.render(<Lazy />);
  });
  await settle();
  expect(failure()?.textContent).toContain(lazyCopy.failed);
});

test("planning#268 a loaded feature draws only once its loaded stylesheets apply, as WebKit holds one back while another sheet loads", async () => {
  // Loaded (it has a sheet) but not applied: not in `document.styleSheets`. happy-dom loads no CSS, so a fake.
  const link = document.createElement("link");
  link.rel = "stylesheet";
  Object.defineProperty(link, "sheet", { configurable: true, value: {} });
  const style = document.createElement("style");
  document.head.append(link, style);
  try {
    const Lazy = lazyFeature<object>(() => Promise.resolve({ default: Feature }));
    await act(async () => {
      root.render(<Lazy />);
    });
    await frames();
    expect(container.textContent).toBe(lazyCopy.loading);
    // Applied: its sheet is now one the document lists.
    Object.defineProperty(link, "sheet", { configurable: true, value: style.sheet });
    await frames();
    expect(container.textContent).toBe("Loaded");
  } finally {
    link.remove();
    style.remove();
  }
});
