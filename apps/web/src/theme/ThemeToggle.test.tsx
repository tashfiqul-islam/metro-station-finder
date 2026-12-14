import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { stubMatchMedia } from "../../test-support/match-media";
import type { TransitionHost } from "./reveal";
import { THEME_KEY, applyPreference, savePreference } from "./theme";
import { ThemeToggle } from "./ThemeToggle";

type StartViewTransition = NonNullable<TransitionHost["startViewTransition"]>;

/**
 * Full storage: reads give `saved`, every write throws. The page reaches it through the `localStorage` getter (a spy
 * on `Storage.prototype.setItem` does not reach happy-dom's store, so it would prove nothing).
 */
function fullStorage(saved: Record<string, string> = {}) {
  const setItem = vi.fn<Storage["setItem"]>(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const store: Storage = {
    length: 0,
    key: () => null,
    clear: () => {},
    getItem: (key) => saved[key] ?? null,
    setItem,
    removeItem: () => {},
  };
  const getter = vi.spyOn(window, "localStorage", "get").mockReturnValue(store);
  return { setItem, restore: () => getter.mockRestore() };
}

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

async function press(name: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
}

test("METRO-105 the button names the current theme and the next one", () => {
  render(<ThemeToggle />);
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
});

test("METRO-105 it starts from the saved preference", () => {
  localStorage.setItem(THEME_KEY, "dark");
  render(<ThemeToggle />);
  expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
});

test("METRO-105 each press cycles System, Light, Dark, System, saving and applying every step", async () => {
  render(<ThemeToggle />);
  const root = document.documentElement;
  await press("Theme: System. Switch to Light");
  expect(root.getAttribute("data-theme")).toBe("light");
  expect(localStorage.getItem(THEME_KEY)).toBe("light");
  await press("Theme: Light. Switch to Dark");
  expect(root.getAttribute("data-theme")).toBe("dark");
  expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  await press("Theme: Dark. Switch to System");
  expect(root.hasAttribute("data-theme")).toBe(false);
  expect(localStorage.getItem(THEME_KEY)).toBe("system");
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
});

test("METRO-105 where View Transitions exist the change runs inside one, loaded on first use", async () => {
  const animate = vi.fn<HTMLElement["animate"]>();
  Reflect.set(document.documentElement, "animate", animate);
  const startViewTransition = vi.fn<StartViewTransition>((update) => {
    update();
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  try {
    render(<ThemeToggle />);
    fireEvent.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" })).toBeTruthy();
    });
    expect(startViewTransition).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
  } finally {
    Reflect.deleteProperty(document, "startViewTransition");
    Reflect.deleteProperty(document.documentElement, "animate");
  }
});

test("METRO-105 under reduced motion the change is immediate even where View Transitions exist", async () => {
  stubMatchMedia(() => true);
  const startViewTransition = vi.fn<StartViewTransition>();
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  try {
    render(<ThemeToggle />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(startViewTransition).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(document, "startViewTransition");
  }
});

test("METRO-105 two quick presses before React re-renders move two steps, not one", async () => {
  render(<ThemeToggle />);
  const button = screen.getByRole("button", { name: "Theme: System. Switch to Light" });
  await act(async () => {
    button.click();
    button.click();
  });
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
});

test("METRO-105 two quick presses while a reveal is running still cycle twice", async () => {
  const animate = vi.fn<HTMLElement["animate"]>();
  Reflect.set(document.documentElement, "animate", animate);
  const startViewTransition = vi.fn<StartViewTransition>((update) => {
    queueMicrotask(update);
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  try {
    render(<ThemeToggle />);
    const button = screen.getByRole("button", { name: "Theme: System. Switch to Light" });
    await act(async () => {
      button.click();
      button.click();
    });
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  } finally {
    Reflect.deleteProperty(document, "startViewTransition");
    Reflect.deleteProperty(document.documentElement, "animate");
  }
});

test("METRO-105 the icon is decorative and the button has no inline style", () => {
  const { container } = render(<ThemeToggle />);
  expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(container.querySelector("[style]")).toBeNull();
});

/** Two theme-color tags as in `theme.test.ts`: each keeps its own colour in `data-system`. */
function addTags(): HTMLMetaElement[] {
  return [
    ["#aaaaaa", "light"],
    ["#111111", "dark"],
  ].map(([content, scheme]) => {
    const tag = document.createElement("meta");
    tag.name = "theme-color";
    tag.content = content ?? "";
    tag.setAttribute("media", `(prefers-color-scheme: ${scheme})`);
    tag.dataset["scheme"] = scheme;
    tag.dataset["system"] = content ?? "";
    document.head.append(tag);
    return tag;
  });
}

/** Another tab's change: set storage, then deliver the event it would raise here. */
async function remote(key: string | null, change: () => void): Promise<void> {
  change();
  await act(async () => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
}

test("METRO-133 a theme saved in another tab applies here: html, button, both theme-color tags, no write", async () => {
  const tags = addTags();
  const setItem = vi.spyOn(Storage.prototype, "setItem");
  try {
    render(<ThemeToggle />);
    await remote(THEME_KEY, () => {
      localStorage.setItem(THEME_KEY, "dark");
      setItem.mockClear();
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
    expect(tags.map((tag) => tag.content)).toEqual(["#111111", "#111111"]);
    expect(setItem).not.toHaveBeenCalled();
  } finally {
    setItem.mockRestore();
    for (const tag of tags) tag.remove();
  }
});

test("METRO-133 localStorage.clear() in another tab (key null) returns this tab to System", async () => {
  localStorage.setItem(THEME_KEY, "dark");
  document.documentElement.setAttribute("data-theme", "dark");
  render(<ThemeToggle />);
  await remote(null, () => {
    localStorage.clear();
  });
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
});

test("METRO-133 an event for another key changes nothing, and a stored invalid value reads as System", async () => {
  render(<ThemeToggle />);
  await remote("other", () => {
    localStorage.setItem(THEME_KEY, "dark");
  });
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
  await remote(THEME_KEY, () => {
    localStorage.setItem(THEME_KEY, "dark");
  });
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  await remote(THEME_KEY, () => {
    localStorage.setItem(THEME_KEY, "blue");
  });
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
});

test("METRO-133 a pageshow after storage changed applies the stored theme", async () => {
  render(<ThemeToggle />);
  localStorage.setItem(THEME_KEY, "light");
  await act(async () => {
    window.dispatchEvent(new Event("pageshow"));
  });
  expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  expect(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" })).toBeTruthy();
});

test("METRO-133 after unmount, storage and pageshow events change nothing", async () => {
  const { unmount } = render(<ThemeToggle />);
  // Live first, so the test fails where no listener exists at all.
  await remote(THEME_KEY, () => {
    localStorage.setItem(THEME_KEY, "dark");
  });
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  unmount();
  document.documentElement.removeAttribute("data-theme");
  await act(async () => {
    window.dispatchEvent(new StorageEvent("storage", { key: THEME_KEY }));
    window.dispatchEvent(new Event("pageshow"));
  });
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
});

test("METRO-133 a press after a remote change to Dark goes to System, not past the stale value", async () => {
  render(<ThemeToggle />);
  await remote(THEME_KEY, () => {
    localStorage.setItem(THEME_KEY, "dark");
  });
  await press("Theme: Dark. Switch to System");
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  expect(localStorage.getItem(THEME_KEY)).toBe("system");
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
});

/** A choice made elsewhere on this page (the Settings screen): applied and saved, no storage event. */
async function chooseHere(theme: "system" | "light" | "dark"): Promise<void> {
  await act(async () => {
    applyPreference(theme, document.documentElement);
    savePreference(theme);
  });
}

test("planning#193 AC1 a theme chosen elsewhere on this page renames the button without a reload", async () => {
  render(<ThemeToggle />);
  await chooseHere("dark");
  expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
  await chooseHere("light");
  expect(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" })).toBeTruthy();
});

test("planning#193 a press after a same-page change to Dark goes to System, not past the stale value", async () => {
  render(<ThemeToggle />);
  await chooseHere("dark");
  await press("Theme: Dark. Switch to System");
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  expect(localStorage.getItem(THEME_KEY)).toBe("system");
});

test("planning#193 a reveal applying an earlier press does not pull later presses back", async () => {
  const animate = vi.fn<HTMLElement["animate"]>();
  Reflect.set(document.documentElement, "animate", animate);
  const updates: (() => void)[] = [];
  const startViewTransition = vi.fn<StartViewTransition>((update) => {
    updates.push(update);
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  try {
    render(<ThemeToggle />);
    const button = screen.getByRole("button", { name: "Theme: System. Switch to Light" });
    await act(async () => {
      button.click();
      button.click();
    });
    await waitFor(() => {
      expect(updates).toHaveLength(2);
    });
    // The first reveal applies Light while Dark is still pending: a third press must still go Dark to System.
    await act(async () => {
      updates[0]?.();
    });
    await act(async () => {
      button.click();
    });
    await waitFor(() => {
      expect(updates).toHaveLength(3);
    });
    await act(async () => {
      updates[1]?.();
      updates[2]?.();
    });
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(localStorage.getItem(THEME_KEY)).toBe("system");
  } finally {
    Reflect.deleteProperty(document, "startViewTransition");
    Reflect.deleteProperty(document.documentElement, "animate");
  }
});

test("planning#193 after unmount a same-page change no longer reaches the button", async () => {
  const { unmount } = render(<ThemeToggle />);
  unmount();
  await chooseHere("dark");
  expect(screen.queryByRole("button")).toBeNull();
});

test("planning#193 a Settings choice made while a header reveal is pending wins: the late reveal applies nothing", async () => {
  const animate = vi.fn<HTMLElement["animate"]>();
  Reflect.set(document.documentElement, "animate", animate);
  const updates: (() => void)[] = [];
  const startViewTransition = vi.fn<StartViewTransition>((update) => {
    updates.push(update);
    return { ready: Promise.resolve(), finished: Promise.resolve() };
  });
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: startViewTransition,
  });
  try {
    render(<ThemeToggle />);
    await press("Theme: System. Switch to Light");
    await waitFor(() => {
      expect(updates).toHaveLength(1);
    });
    await chooseHere("dark");
    await act(async () => {
      updates[0]?.();
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
  } finally {
    Reflect.deleteProperty(document, "startViewTransition");
    Reflect.deleteProperty(document.documentElement, "animate");
  }
});

test("planning#193 with blocked storage a pageshow restore keeps this visit's choice", async () => {
  const blocked = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  try {
    render(<ThemeToggle />);
    await press("Theme: System. Switch to Light");
    await act(async () => {
      window.dispatchEvent(new Event("pageshow"));
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" })).toBeTruthy();
  } finally {
    blocked.mockRestore();
  }
  // Storage works again: a save that sticks hands the truth back to storage.
  await press("Theme: Light. Switch to Dark");
  localStorage.setItem(THEME_KEY, "system");
  await act(async () => {
    window.dispatchEvent(new Event("pageshow"));
  });
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
});

test("planning#193 with full storage a pageshow restore keeps this visit's choice, not the older saved one", async () => {
  document.documentElement.setAttribute("data-theme", "dark");
  const full = fullStorage({ "msf:v1:theme": "dark" });
  try {
    render(<ThemeToggle />);
    await press("Theme: Dark. Switch to System");
    await act(async () => {
      window.dispatchEvent(new Event("pageshow"));
    });
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
    expect(full.setItem).toHaveBeenCalledWith(THEME_KEY, "system");
  } finally {
    full.restore();
  }
  // Leave the module's memory clear for the next test: a save that sticks.
  await press("Theme: System. Switch to Light");
});
