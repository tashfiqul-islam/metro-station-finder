import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

/** Each call of `startAfterIdle`: whether React had already put the shell's toast region in the page. */
const started = vi.hoisted((): boolean[] => []);
vi.mock("./deferred-start", () => ({
  startAfterIdle: () => {
    started.push(document.querySelector(".toast-region") !== null);
  },
}));
// The shell part the offline worker's prompt writes into (`sw/register.ts`); the rest of the app is not needed here.
vi.mock("./AppRoutes", () => ({
  AppRoutes: () => <section className="toast-region" />,
}));

const { app } = await import("./app");

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#294 the start-up chunk is scheduled once, only after React has committed the shell", async () => {
  // Before the first commit nothing is scheduled: the offline worker's prompt must never write into the shell's
  // toast region while React is still adopting the prerendered markup, or hydration fails.
  expect(started).toEqual([]);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(app);
    });
    expect(started).toEqual([true]);
  } finally {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  }
});
