import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { allowConsoleError } from "../test-support/console-guard";
import { ErrorBoundary } from "./error-boundary";
import { lazyCopy, lazyFeature } from "./lazy-feature";
import { rootErrorOptions } from "./report-error";

/** What the root callbacks log (`report-error.ts`): a fixed label and a class name. */
const REPORTED = /^(Render|Recoverable) error: /u;

const LEAK = "Failed to fetch dynamically imported module: https://example.test/a.js?lat=23.81";

function Feature({ name }: { readonly name: string }) {
  return <p>Loaded {name}</p>;
}

type Root = ReturnType<typeof createRoot>;
let container: HTMLElement;
let root: Root;

const settle = () => act(async () => {});
const status = () => container.querySelector("output");
const failure = () => container.querySelector<HTMLElement>("section");
const reloadButton = () => container.querySelector("button");

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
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

test("METRO-104 a resolved chunk renders the feature with its props", async () => {
  const Lazy = lazyFeature(() => Promise.resolve({ default: Feature }));
  await act(async () => {
    root.render(<Lazy name="station" />);
  });
  await settle();
  expect(container.textContent).toBe("Loaded station");
  expect(status()).toBeNull();
  expect(failure()).toBeNull();
});

test("METRO-104 while the chunk is pending a fixed polite status shows, then the feature replaces it", async () => {
  const gate = { release: (_module: { default: typeof Feature }): void => {} };
  const Lazy = lazyFeature(
    () =>
      new Promise<{ default: typeof Feature }>((resolve) => {
        gate.release = resolve;
      }),
  );
  await act(async () => {
    root.render(<Lazy name="late" />);
  });
  expect(status()?.textContent).toBe(lazyCopy.loading);
  // The handoff markup: the text and three bars that assistive tech skips; no spinner, no busy state.
  expect(status()?.getAttribute("role")).toBeNull();
  expect(status()?.tagName).toBe("OUTPUT");
  const bars = container.querySelector(".lazy__bars");
  expect(bars?.getAttribute("aria-hidden")).toBe("true");
  expect(bars?.querySelectorAll(".skeleton__bar")).toHaveLength(3);
  expect(bars?.querySelector(".skeleton__bar--short")).not.toBeNull();
  expect(container.querySelector("svg")).toBeNull();
  expect(container.querySelector("[aria-busy], [role=progressbar]")).toBeNull();
  expect(container.textContent).not.toContain("Loaded");
  await act(async () => {
    gate.release({ default: Feature });
  });
  expect(status()).toBeNull();
  expect(container.textContent).toBe("Loaded late");
});

test("METRO-111 a silent pending shows no status while loading, and a failure still shows the reload region", async () => {
  allowConsoleError(REPORTED);
  const gate = { release: (_module: { default: typeof Feature }): void => {} };
  const Lazy = lazyFeature(
    () =>
      new Promise<{ default: typeof Feature }>((resolve) => {
        gate.release = resolve;
      }),
    undefined,
    null,
  );
  await act(async () => {
    root.render(<Lazy name="quiet" />);
  });
  expect(status()).toBeNull();
  expect(container.textContent).toBe("");
  await act(async () => {
    gate.release({ default: Feature });
  });
  expect(container.textContent).toBe("Loaded quiet");

  const SilentFailure = lazyFeature<{ name: string }>(
    () => Promise.reject(new TypeError(LEAK)),
    undefined,
    null,
  );
  await act(async () => {
    root.render(<SilentFailure name="x" />);
  });
  await settle();
  // A silent (secondary) feature's failure text arrives a task after its status region (planning#177).
  await vi.waitFor(() => expect(failure()?.textContent).toContain(lazyCopy.failed));
});

const LEAKS = ["example.test", "lat=", "23.81", "Failed to fetch"];

test("METRO-104 a rejected import shows the fixed failure copy and never the error text", async () => {
  const errors = allowConsoleError(REPORTED);
  const Lazy = lazyFeature<{ name: string }>(() => Promise.reject(new TypeError(LEAK)));
  await act(async () => {
    root.render(<Lazy name="x" />);
  });
  await settle();
  const region = failure();
  expect(region?.textContent).toContain(lazyCopy.failed);
  // Named by the message itself, through aria-labelledby (the handoff), not by a copy of it in aria-label.
  const message = region?.querySelector(".lazy__text");
  expect(message?.textContent).toBe(lazyCopy.failed);
  expect(region?.getAttribute("aria-labelledby")).toBe(message?.id);
  expect(region?.hasAttribute("aria-label")).toBe(false);
  expect(region?.classList.contains("lazy")).toBe(true);
  expect(region?.querySelector(".empty__icon svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(document.activeElement).toBe(region);
  const shown = container.textContent ?? "";
  for (const fragment of LEAKS) expect(shown).not.toContain(fragment);
  // The only log is the root callback's safe class name.
  const logged = JSON.stringify(errors);
  expect(logged).toContain("TypeError");
  for (const fragment of LEAKS) expect(logged).not.toContain(fragment);
});

test("METRO-104 the button reloads the page and makes no second import attempt", async () => {
  allowConsoleError(REPORTED);
  const load = vi.fn<() => Promise<{ default: typeof Feature }>>(() =>
    Promise.reject(new TypeError(LEAK)),
  );
  const reload = vi.fn<() => void>();
  const Lazy = lazyFeature(load, reload);
  await act(async () => {
    root.render(<Lazy name="again" />);
  });
  await settle();
  expect(load).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  await act(async () => {
    reloadButton()?.click();
  });
  await settle();
  expect(reload).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledTimes(1);
  expect(failure()).not.toBeNull();
});

test("METRO-104 the default reload is window.location.reload", async () => {
  allowConsoleError(REPORTED);
  const reload = vi.fn<() => void>();
  vi.stubGlobal("location", { reload });
  const Lazy = lazyFeature<{ name: string }>(() => Promise.reject(new TypeError(LEAK)));
  await act(async () => {
    root.render(<Lazy name="x" />);
  });
  await settle();
  await act(async () => {
    reloadButton()?.click();
  });
  expect(reload).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});

test("METRO-104 roles and keyboard: focus lands on one named region, not an alert, and the button is native", async () => {
  allowConsoleError(REPORTED);
  const Lazy = lazyFeature<{ name: string }>(() => Promise.reject(new TypeError(LEAK)));
  await act(async () => {
    root.render(<Lazy name="x" />);
  });
  await settle();
  const button = reloadButton();
  expect(button?.tagName).toBe("BUTTON");
  expect(button?.getAttribute("type")).toBe("button");
  expect(button?.className).toBe("btn btn--primary");
  // The button is the one control inside the region, so Tab from the focused region reaches it.
  expect(
    failure()?.querySelectorAll("button, a, input, select, textarea, [tabindex]"),
  ).toHaveLength(1);
  expect(button?.textContent).toBe(lazyCopy.reload);
  button?.focus();
  expect(document.activeElement).toBe(button);
  expect(failure()?.getAttribute("tabindex")).toBe("-1");
  // One announcement path only: moved focus, no live region.
  expect(container.querySelector('[role="alert"], [aria-live]')).toBeNull();
  expect(container.querySelectorAll("output")).toHaveLength(0);
});

function Broken(): never {
  throw new TypeError(LEAK);
}
function BrokenWithLookalike(): never {
  const lookalike: Error = { name: "Lookalike", message: "plain object, not an Error" };
  throw lookalike;
}

test("METRO-105 a loaded feature that throws while rendering reaches the parent boundary, not the load-failure region", async () => {
  allowConsoleError(REPORTED);
  const Lazy = lazyFeature<{ name: string }>(() => Promise.resolve({ default: Broken }));
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <Lazy name="x" />
      </ErrorBoundary>,
    );
  });
  await settle();
  expect(container.textContent).not.toContain(lazyCopy.failed);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong");
  const shown = container.textContent ?? "";
  for (const fragment of LEAKS) expect(shown).not.toContain(fragment);
});

test("METRO-105 a feature's render error is reported exactly once, by the root callback, as a safe class name", async () => {
  const errors = allowConsoleError(REPORTED);
  const Lazy = lazyFeature<{ name: string }>(() => Promise.resolve({ default: Broken }));
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <Lazy name="x" />
      </ErrorBoundary>,
    );
  });
  await settle();
  expect(errors).toEqual([["Render error: TypeError"]]);
});

test("METRO-105 a feature that throws a plain object that only looks like an Error also reaches the parent boundary", async () => {
  allowConsoleError(REPORTED);
  const Lazy = lazyFeature<{ name: string }>(() =>
    Promise.resolve({ default: BrokenWithLookalike }),
  );
  await act(async () => {
    root.render(
      <ErrorBoundary>
        <Lazy name="x" />
      </ErrorBoundary>,
    );
  });
  await settle();
  expect(container.textContent).not.toContain(lazyCopy.failed);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Something went wrong");
});

test("METRO-105 a loader that rejects with a non-Error is still a load failure", async () => {
  allowConsoleError(REPORTED);
  const Lazy = lazyFeature<{ name: string }>(() => Promise.reject("offline"));
  await act(async () => {
    root.render(<Lazy name="x" />);
  });
  await settle();
  expect(failure()?.textContent).toContain(lazyCopy.failed);
});

test("METRO-104 two mounts of one lazy feature share the loaded chunk", async () => {
  const load = vi.fn<() => Promise<{ default: typeof Feature }>>(() =>
    Promise.resolve({ default: Feature }),
  );
  const Lazy = lazyFeature(load);
  await act(async () => {
    root.render(
      <>
        <Lazy name="one" />
        <Lazy name="two" />
      </>,
    );
  });
  await settle();
  expect(load).toHaveBeenCalledTimes(1);
  expect(container.textContent).toBe("Loaded oneLoaded two");
});

test("METRO-177 a secondary feature's failure is an empty polite status first, filled once afterwards, and takes no focus", async () => {
  allowConsoleError(REPORTED);
  vi.useFakeTimers();
  try {
    const Secondary = lazyFeature<{ name: string }>(
      () => Promise.reject(new TypeError(LEAK)),
      undefined,
      null,
    );
    await act(async () => {
      root.render(<Secondary name="x" />);
    });
    await settle();
    const statuses = container.querySelectorAll("output");
    expect(statuses).toHaveLength(1);
    const [region] = statuses;
    // In the page and empty, so assistive technology is already watching when the text arrives.
    expect(region?.textContent).toBe("");
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(region?.textContent).toBe(lazyCopy.failed);
    expect(container.querySelectorAll("output")).toHaveLength(1);
    expect(document.activeElement).toBe(document.body);
    expect(container.textContent).not.toContain("example.test");
  } finally {
    vi.useRealTimers();
  }
});
