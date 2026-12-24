import { datasetProvenance, stationId } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../../../test-support/lazy";
import { stubMatchMedia } from "../../../test-support/match-media";
import { copy } from "../nearest-station/copy";
import { formatIsoDate } from "../nearest-station/format";
import source from "./SettingsScreen.tsx?raw";

/**
 * The pace module keeps this page's choice in memory, so each test loads a fresh module graph: the screen, the
 * header button and the theme module they share. The button's actions are filled in that graph too, as the route table
 * does in the app (ADR-0035 amendment, planning#366).
 */
async function load() {
  vi.resetModules();
  const [
    { default: Screen },
    { ThemeToggle },
    { ToastLive, ToastProvider, ToastRegion },
    recents,
    { startThemeActions },
  ] = await Promise.all([
    import("./SettingsScreen"),
    import("../../theme/ThemeToggle"),
    import("../../shell/toast"),
    import("../place-search/recents"),
    import("../../theme/theme-actions"),
  ]);
  startThemeActions();
  // The screen shows a toast (planning#308), so it renders under the shell's toast provider, as in the app.
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- it renders this fresh graph's screen and toast parts, which the rule does not see through JSX
  function SettingsScreen() {
    return (
      <ToastProvider>
        <Screen />
        <ToastLive />
        <ToastRegion />
      </ToastProvider>
    );
  }
  return { SettingsScreen, ThemeToggle, recents };
}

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

// `load()` resets the module registry but not the transform cache, so the cold first load of the graph happens here,
// with a hook timeout sized for a cold graph (METRO-125, planning#206), not inside a test with a 5 s limit.
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./SettingsScreen"),
    () => import("../../theme/ThemeToggle"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  // No View Transitions in happy-dom, and reduced motion off: a header press applies at once.
  stubMatchMedia(() => false);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  for (const tag of document.querySelectorAll("meta[name=theme-color]")) tag.remove();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

/** The two theme-color tags of `index.html`: each keeps its own colour in `data-system`. */
function addTags(): HTMLMetaElement[] {
  return [
    ["#aaaaaa", "light"],
    ["#111111", "dark"],
  ].map(([content = "", scheme = ""]) => {
    const tag = document.createElement("meta");
    tag.name = "theme-color";
    tag.content = content;
    tag.dataset["scheme"] = scheme;
    tag.dataset["system"] = content;
    document.head.append(tag);
    return tag;
  });
}

const themeGroup = () => screen.getByRole("group", { name: "Theme" });
const paceGroup = () => screen.getByRole("group", { name: "Walking pace" });
const radio = (group: HTMLElement, name: string) =>
  within(group).getByRole<HTMLInputElement>("radio", { name });

test("planning#193 the screen has its eyebrow, one h1 and the three groups in order", async () => {
  const { SettingsScreen } = await load();
  render(<SettingsScreen />);
  expect(screen.getByText("Preferences").className).toBe("eyebrow");
  expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
    "Settings",
  ]);
  expect(screen.getAllByRole("group").map((group) => group.getAttribute("class"))).toEqual([
    "choice-group",
    "choice-group",
    "choice-group",
  ]);
  expect(
    within(themeGroup())
      .getAllByRole("radio")
      .map((r) => r.getAttribute("value")),
  ).toEqual(["system", "light", "dark"]);
  expect(
    within(paceGroup())
      .getAllByRole("radio")
      .map((r) => r.getAttribute("value")),
  ).toEqual(["normal", "slower"]);
  const hint = document.getElementById(paceGroup().getAttribute("aria-describedby") ?? "");
  expect(hint?.textContent).toBe("Slower adds about 60% to walking times.");
  expect(document.querySelector("[style]")).toBeNull();
});

test("planning#193 AC1 choosing Dark applies it, saves it, moves theme-color and renames the header button", async () => {
  const tags = addTags();
  const { SettingsScreen, ThemeToggle } = await load();
  render(
    <>
      <ThemeToggle />
      <SettingsScreen />
    </>,
  );
  expect(radio(themeGroup(), "System").checked).toBe(true);
  await act(async () => {
    fireEvent.click(radio(themeGroup(), "Dark"));
  });
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(localStorage.getItem("msf:v1:theme")).toBe("dark");
  expect(tags.map((tag) => tag.content)).toEqual(["#111111", "#111111"]);
  expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
  expect(radio(themeGroup(), "Dark").checked).toBe(true);
  // System removes the attribute again, so prefers-color-scheme decides.
  await act(async () => {
    fireEvent.click(radio(themeGroup(), "System"));
  });
  expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
  expect(screen.getByRole("button", { name: "Theme: System. Switch to Light" })).toBeTruthy();
});

test("planning#193 AC2 a header press moves the radio group with it", async () => {
  const { SettingsScreen, ThemeToggle } = await load();
  render(
    <>
      <ThemeToggle />
      <SettingsScreen />
    </>,
  );
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Theme: System. Switch to Light" }));
  });
  expect(radio(themeGroup(), "Light").checked).toBe(true);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Theme: Light. Switch to Dark" }));
  });
  expect(radio(themeGroup(), "Dark").checked).toBe(true);
});

test("planning#193 AC2 the screen starts from the theme the page shows", async () => {
  document.documentElement.setAttribute("data-theme", "light");
  const { SettingsScreen } = await load();
  render(<SettingsScreen />);
  expect(radio(themeGroup(), "Light").checked).toBe(true);
});

test("planning#193 AC3 a fresh profile selects Normal; Slower is saved as msf:v1:pace", async () => {
  const { SettingsScreen } = await load();
  render(<SettingsScreen />);
  expect(radio(paceGroup(), "Normal").checked).toBe(true);
  await act(async () => {
    fireEvent.click(radio(paceGroup(), "Slower"));
  });
  expect(radio(paceGroup(), "Slower").checked).toBe(true);
  expect(localStorage.getItem("msf:v1:pace")).toBe("slower");
});

test("planning#193 AC3 a saved Slower is selected after a reload; a stray value reads as Normal", async () => {
  localStorage.setItem("msf:v1:pace", "slower");
  const first = await load();
  const { unmount } = render(<first.SettingsScreen />);
  expect(radio(paceGroup(), "Slower").checked).toBe(true);
  unmount();
  localStorage.setItem("msf:v1:pace", "brisk");
  const second = await load();
  render(<second.SettingsScreen />);
  expect(radio(paceGroup(), "Normal").checked).toBe(true);
});

test("planning#193 AC5 with blocked storage both controls still change the page and nothing throws", async () => {
  const blocked = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new DOMException("blocked", "SecurityError");
  });
  // Restored here as well as by afterEach: under some seeds Vitest 5 left the spy in place for the next test.
  try {
    const { SettingsScreen, ThemeToggle } = await load();
    render(
      <>
        <ThemeToggle />
        <SettingsScreen />
      </>,
    );
    await act(async () => {
      fireEvent.click(radio(themeGroup(), "Dark"));
      fireEvent.click(radio(paceGroup(), "Slower"));
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(radio(themeGroup(), "Dark").checked).toBe(true);
    expect(radio(paceGroup(), "Slower").checked).toBe(true);
    expect(screen.getByRole("button", { name: "Theme: Dark. Switch to System" })).toBeTruthy();
  } finally {
    blocked.mockRestore();
  }
});

test("planning#193 AC5 with full storage both controls still change the page and nothing throws", async () => {
  const full = fullStorage();
  // Restored here as well as by afterEach: under some seeds Vitest 5 left the spy in place for the next test.
  try {
    const { SettingsScreen } = await load();
    render(<SettingsScreen />);
    await act(async () => {
      fireEvent.click(radio(themeGroup(), "Light"));
      fireEvent.click(radio(paceGroup(), "Slower"));
    });
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(radio(paceGroup(), "Slower").checked).toBe(true);
    expect(full.setItem).toHaveBeenCalledWith("msf:v1:pace", "slower");
  } finally {
    full.restore();
  }
});

test("planning#193 AC6 the footnote shows the dataset's fare source, then the About line", async () => {
  const { SettingsScreen } = await load();
  const { container } = render(<SettingsScreen />);
  const notes = [...container.querySelectorAll(".footnote")].map((note) => note.textContent);
  expect(notes).toEqual([
    copy.faresAsOf(
      formatIsoDate(datasetProvenance.fares.noticeDate),
      formatIsoDate(datasetProvenance.fares.officialTableRetrieved),
    ),
    "Station positions and the fare table are bundled with the app. Routes, place search and the base map come from Google.",
  ]);
});

test("planning#193 AC6 no literal date appears in the component", () => {
  const months =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/u;
  expect(source).not.toMatch(/\d{4}-\d{2}-\d{2}/u);
  expect(source).not.toMatch(months);
  expect(source).not.toMatch(/\b(19|20)\d{2}\b/u);
});

test("planning#308 Clear recent stations empties the recents, says so, and Undo puts them back", async () => {
  const { SettingsScreen, recents } = await load();
  recents.setRecents([stationId("agargaon"), stationId("motijheel")]);
  render(<SettingsScreen />);
  const button = screen.getByRole("button", { name: "Clear recent stations" });
  // The same group pattern as Theme and Walking pace: a fieldset named by its legend, described by its hint.
  const group = screen.getByRole("group", { name: "Recent stations" });
  expect(group.contains(button)).toBe(true);
  const hint = document.getElementById(group.getAttribute("aria-describedby") ?? "");
  expect(hint?.textContent).toBe("Stations you pick in search are kept on this device only.");
  act(() => {
    fireEvent.click(button);
  });
  expect(recents.readRecents()).toEqual([]);
  expect(localStorage.getItem(recents.RECENTS_KEY)).toBe("");
  expect(screen.getByRole("status").textContent).toBe("Recent stations cleared");
  const undo = await screen.findByRole("button", { name: "Undo" });
  act(() => {
    fireEvent.click(undo);
  });
  expect(recents.readRecents()).toEqual(["agargaon", "motijheel"]);
});

test("planning#308 with nothing to clear the press still says so, with no Undo", async () => {
  const { SettingsScreen, recents } = await load();
  render(<SettingsScreen />);
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Clear recent stations" }));
  });
  expect(recents.readRecents()).toEqual([]);
  expect(screen.getByRole("status").textContent).toBe("Recent stations cleared");
  await screen.findByText("Recent stations cleared", { selector: ".toast *" });
  expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
});

test("planning#356 the screen links the Terms and privacy page", async () => {
  const { SettingsScreen } = await load();
  render(<SettingsScreen />);
  const terms = screen.getByRole("link", { name: "Terms and privacy" });
  expect(terms.getAttribute("href")).toBe("/terms");
});
