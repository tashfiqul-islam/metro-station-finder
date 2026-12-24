import { afterEach, expect, test, vi } from "vitest";

import { stubMatchMedia } from "../../test-support/match-media";
import { REVEAL_MS, revealTheme } from "./reveal";
import type { TransitionHost } from "./reveal";

type StartViewTransition = NonNullable<TransitionHost["startViewTransition"]>;

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.className = "";
});

function stubMotion(reduced: boolean): void {
  stubMatchMedia((query) => reduced && query.includes("reduce"));
}

const settled = { ready: Promise.resolve(), finished: Promise.resolve() };
const skipped = (): Promise<never> => Promise.reject(new DOMException("skipped", "AbortError"));

test("without View Transitions the theme changes at once", async () => {
  stubMotion(false);
  const change = vi.fn<() => void>();
  await revealTheme(change, { x: 1, y: 2 }, { documentElement: document.documentElement });
  expect(change).toHaveBeenCalledTimes(1);
  expect(document.documentElement.classList.contains("vt-theme")).toBe(false);
});

test("under reduced motion the theme changes at once even with View Transitions", async () => {
  stubMotion(true);
  const startViewTransition = vi.fn<StartViewTransition>();
  const change = vi.fn<() => void>();
  await revealTheme(
    change,
    { x: 1, y: 2 },
    { documentElement: document.documentElement, startViewTransition },
  );
  expect(change).toHaveBeenCalledTimes(1);
  expect(startViewTransition).not.toHaveBeenCalled();
});

test("with View Transitions the change runs inside the transition and a circle reveal is animated", async () => {
  stubMotion(false);
  const animate = vi.fn<HTMLElement["animate"]>();
  const root = document.documentElement;
  Reflect.set(root, "animate", animate);
  let during = false;
  const startViewTransition = (callback: () => void) => {
    during = root.classList.contains("vt-theme");
    callback();
    return settled;
  };
  const change = vi.fn<() => void>();
  await revealTheme(change, { x: 10, y: 20 }, { documentElement: root, startViewTransition });
  expect(during).toBe(true);
  expect(change).toHaveBeenCalledTimes(1);
  expect(animate).toHaveBeenCalledWith(
    {
      clipPath: [
        "circle(0px at 10px 20px)",
        expect.stringMatching(/^circle\([\d.]+px at 10px 20px\)$/u),
      ],
    },
    expect.objectContaining({
      duration: REVEAL_MS,
      pseudoElement: "::view-transition-new(root)",
    }),
  );
  expect(root.classList.contains("vt-theme")).toBe(false);
  Reflect.deleteProperty(root, "animate");
});

test("a reveal cut short by a second one leaves the marker until the second ends", async () => {
  stubMotion(false);
  const root = document.documentElement;
  Reflect.set(root, "animate", vi.fn<HTMLElement["animate"]>());
  const finish: (() => void)[] = [];
  const startViewTransition: StartViewTransition = (callback) => {
    callback();
    const finished = new Promise<void>((resolve) => {
      finish.push(resolve);
    });
    return { ready: Promise.resolve(), finished };
  };
  const reveal = () =>
    revealTheme(vi.fn(), { x: 0, y: 0 }, { documentElement: root, startViewTransition });
  const first = reveal();
  const second = reveal();
  finish[0]?.();
  await first;
  expect(root.classList.contains("vt-theme")).toBe(true);
  finish[1]?.();
  await second;
  expect(root.classList.contains("vt-theme")).toBe(false);
  Reflect.deleteProperty(root, "animate");
});

test("a skipped transition still applies the change once and clears the marker", async () => {
  stubMotion(false);
  const change = vi.fn<() => void>();
  await revealTheme(
    change,
    { x: 0, y: 0 },
    {
      documentElement: document.documentElement,
      startViewTransition: () => ({ ready: skipped(), finished: Promise.resolve() }),
    },
  );
  expect(change).toHaveBeenCalledTimes(1);
  expect(document.documentElement.classList.contains("vt-theme")).toBe(false);
});

test("a skipped transition whose callback did run does not apply the change twice", async () => {
  stubMotion(false);
  const change = vi.fn<() => void>();
  await revealTheme(
    change,
    { x: 0, y: 0 },
    {
      documentElement: document.documentElement,
      startViewTransition: (callback) => {
        callback();
        return { ready: skipped(), finished: Promise.resolve() };
      },
    },
  );
  expect(change).toHaveBeenCalledTimes(1);
});
