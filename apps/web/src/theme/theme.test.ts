import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  THEME_KEY,
  applyPreference,
  appliedPreference,
  isThemePreference,
  nextPreference,
  readPreference,
  savePreference,
  subscribePreference,
  syncThemeColor,
} from "./theme";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.className = "";
  for (const tag of document.querySelectorAll("meta[name=theme-color]")) tag.remove();
});

test("METRO-169 the storage key is the versioned one theme-boot.js reads", () => {
  expect(THEME_KEY).toBe("msf:v1:theme");
});

test("METRO-105 the preference cycles System, Light, Dark, System", () => {
  expect(nextPreference("system")).toBe("light");
  expect(nextPreference("light")).toBe("dark");
  expect(nextPreference("dark")).toBe("system");
});

test("METRO-105 isThemePreference accepts exactly the three values", () => {
  for (const value of ["system", "light", "dark"]) expect(isThemePreference(value)).toBe(true);
  for (const value of ["", "Dark", null, undefined, 1, {}])
    expect(isThemePreference(value)).toBe(false);
});

/** A store holding at most one theme value under `key`. */
const holding = (value: string | null, key = THEME_KEY) => ({
  getItem: (asked: string) => (asked === key ? value : null),
  setItem: vi.fn<Storage["setItem"]>(),
  removeItem: vi.fn<Storage["removeItem"]>(),
});

test("METRO-105 readPreference returns a saved value and System for anything else", () => {
  expect(readPreference(holding("dark"))).toBe("dark");
  expect(readPreference(holding("light"))).toBe("light");
  expect(readPreference(holding(null))).toBe("system");
  expect(readPreference(holding("purple"))).toBe("system");
  expect(readPreference(null)).toBe("system");
});

test("METRO-169 a theme saved under the legacy key is read and moved to the versioned key", () => {
  const legacy = holding("dark", "msf-theme");
  expect(readPreference(legacy)).toBe("dark");
  expect(legacy.setItem).toHaveBeenCalledWith(THEME_KEY, "dark");
  expect(legacy.removeItem).toHaveBeenCalledWith("msf-theme");
});

test("METRO-105 readPreference survives storage that throws", () => {
  const blocked = {
    ...holding(null),
    getItem: (): string => {
      throw new DOMException("blocked", "SecurityError");
    },
  };
  expect(readPreference(blocked)).toBe("system");
});

test("METRO-105 readPreference and savePreference use window.localStorage by default", () => {
  localStorage.clear();
  savePreference("dark");
  expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  expect(readPreference()).toBe("dark");
  localStorage.clear();
});

test("METRO-105 blocked window.localStorage reads as System and a save is ignored", () => {
  vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  expect(readPreference()).toBe("system");
  expect(() => savePreference("light")).not.toThrow();
});

test("METRO-105 savePreference ignores a store that throws", () => {
  const full = {
    ...holding(null),
    setItem: (): void => {
      throw new DOMException("full", "QuotaExceededError");
    },
  };
  expect(() => savePreference("light", full)).not.toThrow();
  expect(() => savePreference("light", null)).not.toThrow();
});

test("METRO-105 applyPreference sets data-theme for light and dark and removes it for System", () => {
  const root = document.documentElement;
  applyPreference("dark", root);
  expect(root.getAttribute("data-theme")).toBe("dark");
  applyPreference("light", root);
  expect(root.getAttribute("data-theme")).toBe("light");
  applyPreference("system", root);
  expect(root.hasAttribute("data-theme")).toBe(false);
});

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

test("METRO-119 applyPreference moves both theme-color tags with the theme and System restores each", () => {
  const tags = addTags();
  const now = () => tags.map((tag) => tag.content);
  applyPreference("dark", document.documentElement);
  expect(now()).toEqual(["#111111", "#111111"]);
  applyPreference("light", document.documentElement);
  expect(now()).toEqual(["#aaaaaa", "#aaaaaa"]);
  applyPreference("system", document.documentElement);
  expect(now()).toEqual(["#aaaaaa", "#111111"]);
  for (const tag of tags) tag.remove();
});

test("METRO-119 a page with no theme-color tag is left alone", () => {
  expect(() => syncThemeColor("dark", document)).not.toThrow();
});

test("METRO-119 a tag with no data attributes keeps its own content under every preference", () => {
  const tag = document.createElement("meta");
  tag.name = "theme-color";
  tag.content = "#cccccc";
  document.head.append(tag);
  for (const preference of ["system", "light", "dark"] as const) {
    syncThemeColor(preference, document);
    expect(tag.content, preference).toBe("#cccccc");
  }
  tag.remove();
});

test("METRO-119 a theme with no tag of its own gives every tag its own colour, never a blank", () => {
  const [light, dark] = addTags();
  dark?.remove();
  syncThemeColor("dark", document);
  expect(light?.content).toBe("#aaaaaa");
  light?.remove();
});

test("METRO-119 a scheme tag without data-system lends nothing, so each tag keeps its own colour", () => {
  const [light, dark] = addTags();
  delete light?.dataset["system"];
  if (light) light.content = "#bbbbbb";
  syncThemeColor("light", document);
  expect(dark?.content).toBe("#111111");
  expect(light?.content).toBe("#bbbbbb");
  light?.remove();
  dark?.remove();
});

beforeEach(() => {
  localStorage.clear();
});

test("planning#193 appliedPreference reads the page's theme from data-theme, System without one", () => {
  const root = document.documentElement;
  expect(appliedPreference()).toBe("system");
  root.setAttribute("data-theme", "dark");
  expect(appliedPreference()).toBe("dark");
  root.setAttribute("data-theme", "light");
  expect(appliedPreference(root)).toBe("light");
  root.setAttribute("data-theme", "purple");
  expect(appliedPreference()).toBe("system");
});

test("planning#193 every applyPreference tells each subscriber on this page, until it unsubscribes", () => {
  const heard: string[] = [];
  const first = subscribePreference(() => heard.push(`a:${appliedPreference()}`));
  const second = subscribePreference(() => heard.push(`b:${appliedPreference()}`));
  applyPreference("dark", document.documentElement);
  first();
  applyPreference("system", document.documentElement);
  second();
  applyPreference("light", document.documentElement);
  expect(heard).toEqual(["a:dark", "b:dark", "b:system"]);
});
