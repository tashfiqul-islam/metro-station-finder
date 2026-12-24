import { baselineDataset } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, onTestFinished, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../../../test-support/lazy";
import { line } from "../../icons/shapes/line";
import { locate } from "../../icons/shapes/locate";
import { settings } from "../../icons/shapes/settings";
import { ticket } from "../../icons/shapes/ticket";
import { arrivalFocus, setRoutePaths } from "../../navigation";
import { THEME_KEY } from "../../theme/theme";
import { AppShell } from "../AppShell";
import type { Snap } from "../sheet";
import { PaletteLauncher } from "./PaletteLauncher";

const ROUTES = ["/", "/fare", "/line", "/settings", "/station"];
/** The tab icons the route table hands the palette. */
const TABS = [
  { path: "/", nav: { icon: locate } },
  { path: "/fare", nav: { icon: ticket } },
  { path: "/line", nav: { icon: line } },
  { path: "/settings", nav: { icon: settings } },
];
const NAME = "Search stations and actions";

beforeAll(async () => {
  await preloadLazy(
    () => import("./CommandPalette"),
    () => import("./PaletteTrigger"),
    () => import("../OfflineChip"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  window.history.replaceState(null, "", "/line");
  setRoutePaths(ROUTES);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setRoutePaths([]);
});

/** The shell with the launcher in its controls cluster, as `AppRoutes` draws it, and a text field of a screen. */
async function show({
  platform = "Win32",
  snap = "half",
}: { readonly platform?: string; readonly snap?: Snap } = {}) {
  render(
    <AppShell actions={<PaletteLauncher tabs={TABS} platform={platform} />} initialSnap={snap}>
      <h1>Screen</h1>
      <label>
        Note
        <input type="text" />
      </label>
    </AppShell>,
  );
  // The trigger is a lazy chunk, drawn once it has loaded.
  await screen.findAllByRole("button", { name: new RegExp(NAME, "u") });
}

/** Presses Ctrl+K (or Cmd+K) where focus is; returns whether the page let the browser have the key. */
async function shortcut(meta = false): Promise<boolean> {
  let passed = true;
  await act(async () => {
    passed = fireEvent.keyDown(document.activeElement ?? document.body, {
      key: "k",
      ctrlKey: !meta,
      metaKey: meta,
    });
  });
  return passed;
}

async function key(name: string): Promise<void> {
  await act(async () => {
    fireEvent.keyDown(input(), { key: name });
  });
}

async function type(text: string): Promise<void> {
  await act(async () => {
    fireEvent.change(input(), { target: { value: text } });
  });
}

const dialog = () => screen.getByRole("dialog", { name: NAME });
const input = () => within(dialog()).getByRole<HTMLInputElement>("combobox", { name: NAME });
const options = () => within(dialog()).queryAllByRole("option");
const names = () => options().map((option) => option.querySelector(".palette__label")?.textContent);
const selected = () =>
  options().filter((option) => option.getAttribute("aria-selected") === "true");
const snapOf = () => document.querySelector(".app")?.getAttribute("data-snap");
const themeButton = () => screen.getByRole("button", { name: /^Theme:/u });

/** Exactly one option is active, it is the named one, and the input points at it. */
function expectActive(name: string): void {
  const [active] = selected();
  expect(selected()).toHaveLength(1);
  expect(active?.textContent).toContain(name);
  expect(input().getAttribute("aria-activedescendant")).toBe(active?.id);
}

test("Ctrl+K opens the modal palette with focus in its input and the page behind inert; Ctrl+K again closes it and focus returns", async () => {
  await show();
  themeButton().focus();
  expect(await shortcut()).toBe(false);
  const box = dialog();
  expect(box.getAttribute("aria-modal")).toBe("true");
  expect(document.activeElement).toBe(input());
  const scrim = box.parentElement;
  const behind = [...document.body.children].filter((node) => node !== scrim);
  expect(behind.length).toBeGreaterThan(0);
  for (const node of behind) expect(node.hasAttribute("inert")).toBe(true);
  expect(scrim?.hasAttribute("inert")).toBe(false);

  expect(await shortcut()).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  for (const node of behind) expect(node.hasAttribute("inert")).toBe(false);
  expect(document.activeElement).toBe(themeButton());
});

test("keys typed before the palette is drawn become its query; Enter and the keys never reach the page", async () => {
  await show();
  themeButton().focus();
  const passed: boolean[] = [];
  await act(async () => {
    // One task: the palette is not drawn until the act ends, as while its chunk loads.
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true });
    for (const name of ["f", "a", "x", "Backspace", "r", "m", "Enter"])
      passed.push(fireEvent.keyDown(themeButton(), { key: name }));
    // A shortcut chord and a key that prints nothing are left alone.
    passed.push(fireEvent.keyDown(themeButton(), { key: "c", ctrlKey: true }));
    passed.push(fireEvent.keyDown(themeButton(), { key: "Tab" }));
  });
  expect(passed).toEqual([false, false, false, false, false, false, false, true, true]);
  expect(input().value).toBe("farm");
  expect(document.activeElement).toBe(input());
  expectActive("Farmgate");
  // Drawn: the input takes keys itself, and the launcher holds nothing back.
  expect(fireEvent.keyDown(input(), { key: "g" })).toBe(true);
  await key("Escape");
  expect(document.activeElement).toBe(themeButton());
  // The next opening starts empty.
  await shortcut();
  expect(input().value).toBe("");
});

test("AltGr characters (Ctrl and Alt both reported) are held for the query too", async () => {
  await show();
  themeButton().focus();
  let passed = true;
  await act(async () => {
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true });
    passed = fireEvent.keyDown(themeButton(), { key: "ł", ctrlKey: true, altKey: true });
  });
  expect(passed).toBe(false);
  expect(input().value).toBe("ł");
});

/**
 * A keydown whose `getModifierState("AltGraph")` reports `altGraph` as a browser does. happy-dom's reports `altKey`
 * for "AltGraph", so it cannot tell Alt from AltGr.
 */
function modifiedKey(
  init: { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean },
  altGraph: boolean,
): boolean {
  const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
  const base = event.getModifierState.bind(event);
  Object.defineProperty(event, "getModifierState", {
    value: (name: string) => (name === "AltGraph" ? altGraph : base(name)),
  });
  return themeButton().dispatchEvent(event);
}

/** Opens the palette and presses the keys in the one task before it is drawn; returns whether each reached the page. */
async function heldWhileLoading(presses: readonly (() => boolean)[]): Promise<boolean[]> {
  const passed: boolean[] = [];
  await act(async () => {
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true });
    for (const press of presses) passed.push(press());
  });
  return passed;
}

test("AltGr with the AltGraph state reported is held; Alt+f and Ctrl+Alt+f without it are shortcuts, not held", async () => {
  await show();
  themeButton().focus();
  const passed = await heldWhileLoading([
    () => modifiedKey({ key: "ł", ctrlKey: true, altKey: true }, true),
    () => modifiedKey({ key: "f", altKey: true }, false),
    () => modifiedKey({ key: "f", ctrlKey: true, altKey: true }, false),
  ]);
  expect(passed).toEqual([false, true, true]);
  expect(input().value).toBe("ł");
});

test("on an Apple platform an Option-typed character is held, while Option chords and dead keys are not", async () => {
  await show({ platform: "MacIntel" });
  themeButton().focus();
  // Chromium reports Option as Alt only (no AltGraph), with the composed character as the key.
  const passed = await heldWhileLoading([
    () => modifiedKey({ key: "å", altKey: true }, false),
    () => modifiedKey({ key: "ƒ", altKey: true }, false),
    () => modifiedKey({ key: "ƒ", altKey: true, metaKey: true }, false),
    () => modifiedKey({ key: "f", altKey: true, ctrlKey: true }, false),
    () => modifiedKey({ key: "Dead", altKey: true }, false),
  ]);
  expect(passed).toEqual([false, false, true, true, true]);
  expect(input().value).toBe("åƒ");
});

test("focus moving while the palette loads drops the held keys, so the palette starts empty", async () => {
  await show();
  themeButton().focus();
  await act(async () => {
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true });
    fireEvent.keyDown(themeButton(), { key: "f" });
    screen.getByRole("textbox", { name: "Note" }).focus();
  });
  expect(input().value).toBe("");
});

test("closing the palette returns focus to an svg that had it, as the line map does", async () => {
  await show();
  const drawing = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  drawing.setAttribute("tabindex", "0");
  screen.getByRole("main").append(drawing);
  drawing.focus();
  expect(document.activeElement).toBe(drawing);
  await shortcut();
  expect(document.activeElement).toBe(input());
  await key("Escape");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(drawing);
});

test("the shortcut opens the palette when nothing on the page has focus", async () => {
  await show();
  const nothing = vi.spyOn(document, "activeElement", "get").mockReturnValue(null);
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    nothing.mockRestore();
  });
  expect(document.activeElement).toBe(input());
  await key("Escape");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("Escape before the palette is drawn cancels the opening and drops the keys", async () => {
  await show();
  themeButton().focus();
  let escaped = true;
  await act(async () => {
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true });
    fireEvent.keyDown(themeButton(), { key: "f" });
    escaped = fireEvent.keyDown(themeButton(), { key: "Escape" });
  });
  expect(escaped).toBe(false);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(themeButton());
  // Keys reach the page again, and the next opening starts empty.
  expect(fireEvent.keyDown(themeButton(), { key: "Enter" })).toBe(true);
  await shortcut();
  expect(input().value).toBe("");
});

test("keys are held for a bounded time only; a load that never ends gives them back to the page", async () => {
  await show();
  themeButton().focus();
  const now = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
  const passed: boolean[] = [];
  await act(async () => {
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true });
    passed.push(fireEvent.keyDown(themeButton(), { key: "f" }));
    now.mockReturnValue(1_000_000 + 2999);
    passed.push(fireEvent.keyDown(themeButton(), { key: "a" }));
    now.mockReturnValue(1_000_000 + 3000);
    passed.push(
      fireEvent.keyDown(themeButton(), { key: "r" }),
      fireEvent.keyDown(themeButton(), { key: "Enter" }),
    );
  });
  expect(passed).toEqual([false, false, true, true]);
  // What was held in time still becomes the query.
  expect(input().value).toBe("fa");
});

test("Cmd+K opens it too; Escape and a click on the scrim close it and return focus", async () => {
  await show();
  themeButton().focus();
  await shortcut(true);
  await key("Escape");
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(themeButton());

  await shortcut();
  // A click inside the box keeps it open; one on the scrim around it closes it.
  await act(async () => {
    fireEvent.click(dialog());
  });
  expect(dialog()).toBeTruthy();
  await act(async () => {
    const scrim = dialog().parentElement ?? document.body;
    fireEvent.pointerDown(scrim);
    fireEvent.click(scrim);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(themeButton());
});

test("the shortcut is not taken from a text field outside the palette; other keys never open it", async () => {
  await show();
  screen.getByRole("textbox", { name: "Note" }).focus();
  expect(await shortcut()).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  themeButton().focus();
  await act(async () => {
    fireEvent.keyDown(themeButton(), { key: "k" });
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(themeButton(), { key: "k", ctrlKey: true, altKey: true });
    fireEvent.keyDown(themeButton(), { key: "j", ctrlKey: true });
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the empty query lists the actions, then 16 stations in line order, with one active option showing the Enter icon", async () => {
  await show();
  await shortcut();
  expect(names()).toEqual([
    "Use my location",
    "Route and fare",
    "Line",
    "Settings",
    "Switch to dark theme",
    ...baselineDataset.stations.map((station) => station.name),
  ]);
  expect(within(dialog()).getByRole("group", { name: "Actions" })).toBeTruthy();
  const stations = within(dialog()).getByRole("group", { name: "Stations" });
  expect(within(stations).getAllByRole("option")).toHaveLength(16);
  expect(within(stations).getByText("Stop 11 of 16")).toBeTruthy();
  const [active] = selected();
  expect(selected()).toHaveLength(1);
  expect(active?.textContent).toContain("Use my location");
  expect(input().getAttribute("aria-activedescendant")).toBe(active?.id);
  expect(input().getAttribute("aria-expanded")).toBe("true");
  expect(active?.querySelector(".palette__enter")?.getAttribute("aria-hidden")).toBe("true");
  // The footer repeats the keys and is hidden from assistive technology.
  expect(dialog().querySelector(".palette__foot")?.getAttribute("aria-hidden")).toBe("true");
});

test("only the actions whose route is in the table show, and no station without Station detail", async () => {
  setRoutePaths(["/", "/settings"]);
  await show();
  await shortcut();
  expect(names()).toEqual(["Use my location", "Settings", "Switch to dark theme"]);
});

test("the text filters: theme, farm, and an empty state for Sadarghat", async () => {
  await show();
  await shortcut();
  await type("theme");
  expect(names()).toEqual(["Switch to dark theme"]);
  await type("farm");
  expect(names()).toEqual(["Farmgate"]);
  expect(selected()[0]?.textContent).toContain("Farmgate");
  await type("Sadarghat");
  expect(options()).toEqual([]);
  const status = within(dialog()).getByRole("status");
  expect(status.textContent).toBe("No results Try a station name, or an action like “Theme”.");
  expect(input().getAttribute("aria-expanded")).toBe("false");
  expect(input().getAttribute("aria-activedescendant")).toBeNull();
  // Enter and the arrows do nothing with no option.
  await key("ArrowDown");
  await key("Enter");
  expect(dialog()).toBeTruthy();
});

test("ArrowDown, ArrowUp and the pointer move the one active option, scroll it into view and set aria-activedescendant", async () => {
  const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
  await show();
  await shortcut();
  await key("ArrowDown");
  expectActive("Route and fare");
  expect(scrolled).toHaveBeenLastCalledWith({ block: "nearest" });
  await key("ArrowUp");
  await key("ArrowUp");
  expectActive("Motijheel");
  await key("ArrowDown");
  expectActive("Use my location");
  const farmgate = options().find((option) => option.textContent.includes("Farmgate"));
  await act(async () => {
    fireEvent.pointerMove(farmgate ?? document.body);
  });
  expectActive("Farmgate");
  // Moving on within the row keeps it active.
  await act(async () => {
    fireEvent.pointerMove(farmgate ?? document.body);
  });
  expectActive("Farmgate");
  // A key the list does not use goes to the input.
  await key("Home");
  expectActive("Farmgate");
});

test("Enter on Settings navigates in the page and closes the palette; a click runs a row too", async () => {
  await show();
  await shortcut();
  await type("settings");
  await key("Enter");
  expect(window.location.pathname).toBe("/settings");
  expect(screen.queryByRole("dialog")).toBeNull();

  await shortcut();
  const fare = options().find((option) => option.textContent.includes("Route and fare"));
  await act(async () => {
    fireEvent.click(fare ?? document.body);
  });
  expect(window.location.pathname).toBe("/fare");
  await shortcut();
  await type("line");
  await key("Enter");
  expect(window.location.pathname).toBe("/line");
});

test("Enter on a station opens Station detail and brings a peeking sheet to half", async () => {
  await show({ snap: "peek" });
  await shortcut();
  await type("farm");
  await key("Enter");
  expect(window.location.pathname + window.location.search).toBe("/station/farmgate");
  expect(snapOf()).toBe("half");
});

test("a station leaves a full sheet as it is", async () => {
  await show({ snap: "full" });
  await shortcut();
  await type("farm");
  await key("Enter");
  expect(window.location.pathname).toBe("/station/farmgate");
  expect(snapOf()).toBe("full");
});

test("Use my location goes to Nearby with the sheet at half and its button as the focus target, and asks for no position", async () => {
  const getCurrentPosition = vi.fn<Geolocation["getCurrentPosition"]>();
  const watchPosition = vi.fn<Geolocation["watchPosition"]>();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition, watchPosition, clearWatch: vi.fn<Geolocation["clearWatch"]>() },
  });
  onTestFinished(() => {
    Reflect.deleteProperty(navigator, "geolocation");
  });
  await show({ snap: "peek" });
  await shortcut();
  await key("Enter");
  expect(window.location.pathname).toBe("/");
  expect(snapOf()).toBe("half");
  expect(arrivalFocus()).toBe(".ns-locate, button.dir-field");
  expect(getCurrentPosition).not.toHaveBeenCalled();
  expect(watchPosition).not.toHaveBeenCalled();
});

test("the theme action switches to the opposite appearance, is saved, and then offers the other one", async () => {
  await show();
  await shortcut();
  await type("theme");
  await key("Enter");
  expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  expect(localStorage.getItem(THEME_KEY)).toBe("dark");
  expect(screen.queryByRole("dialog")).toBeNull();
  // The header button follows through the same-page signal.
  expect(themeButton().getAttribute("aria-label")).toBe("Theme: Dark. Switch to System");
  await shortcut();
  await type("theme");
  expect(names()).toEqual(["Switch to light theme"]);
  await key("Enter");
  expect(document.documentElement.getAttribute("data-theme")).toBe("light");
});

test("the theme action follows the system appearance while the preference is System", async () => {
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  await show();
  await shortcut();
  await type("theme");
  expect(names()).toEqual(["Switch to light theme"]);
});

test("the trigger shows ⌘K on an Apple platform and Ctrl K elsewhere", async () => {
  await show({ platform: "MacIntel" });
  expect(document.querySelector(".search-trigger kbd")?.textContent).toBe("⌘K");
  cleanup();
  await show({ platform: "Win32" });
  expect(document.querySelector(".search-trigger kbd")?.textContent).toBe("Ctrl K");
});

test("the trigger opens the palette, says it does, names the shortcut, and takes focus back on close", async () => {
  await show();
  const [wide, icon] = screen.getAllByRole("button", { name: new RegExp(NAME, "u") });
  for (const button of [wide, icon]) {
    expect(button?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(button?.getAttribute("aria-keyshortcuts")).toBe("Control+K Meta+K");
  }
  expect(icon?.getAttribute("aria-label")).toBe(NAME);
  await act(async () => {
    fireEvent.click(icon ?? document.body);
  });
  expect(document.activeElement).toBe(input());
  await key("Escape");
  expect(document.activeElement).toBe(icon);
});

test("Escape closes the palette wherever focus is, and focus returns to the opener", async () => {
  await show();
  themeButton().focus();
  await shortcut();
  // Focus has left the input (a Tab out of the dialog lands on the page body).
  input().blur();
  expect(document.activeElement).toBe(document.body);
  await act(async () => {
    fireEvent.keyDown(document.body, { key: "Escape" });
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(themeButton());
});

test("a press in the box off the input keeps focus in the input or brings it back", async () => {
  await show();
  await shortcut();
  const foot = dialog().querySelector(".palette__foot");
  if (foot === null) throw new Error("no footer");
  input().blur();
  await act(async () => {
    // The press must not move focus out (its default is prevented) ...
    expect(fireEvent.mouseDown(foot)).toBe(false);
    fireEvent.pointerDown(foot);
  });
  // ... and focus comes back to the input.
  expect(document.activeElement).toBe(input());
  // A press on the input itself is the browser's own.
  expect(fireEvent.mouseDown(input())).toBe(true);
});

test("only a press that starts and ends on the scrim closes the palette", async () => {
  await show();
  await shortcut();
  const scrim = dialog().parentElement ?? document.body;
  // A text selection that starts in the box and ends on the scrim: the click lands on the scrim.
  await act(async () => {
    fireEvent.pointerDown(input());
    fireEvent.click(scrim);
  });
  expect(dialog()).toBeTruthy();
  await act(async () => {
    fireEvent.pointerDown(scrim);
    fireEvent.click(scrim);
  });
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("a held shortcut (key repeat) does not toggle the palette again", async () => {
  await show();
  themeButton().focus();
  await shortcut();
  await act(async () => {
    fireEvent.keyDown(input(), { key: "k", ctrlKey: true, repeat: true });
  });
  expect(dialog()).toBeTruthy();
});

test("the actions show their tab's icon from the route table", async () => {
  await show();
  await shortcut();
  const icons = options()
    .slice(0, 4)
    .map((option) => option.querySelectorAll(".palette__icon svg").length);
  expect(icons).toEqual([1, 1, 1, 1]);
});
