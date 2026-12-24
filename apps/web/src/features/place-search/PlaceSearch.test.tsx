import { DHAKA_AREA, baselineDataset, stationId } from "@metro/core";
import type { Coordinate, Station } from "@metro/core";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode } from "react";
import type { ReactNode } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { MapsContext } from "../../adapters/maps/context";
import type { MapsState, PlaceSearchService, PlaceSuggestion } from "../../adapters/maps/context";
import { search } from "../../icons/shapes/search";
import { wifiOff } from "../../icons/shapes/wifi-off";
import { copy } from "../nearest-station/copy";
import { PlaceSearch, SEARCH_INPUT_ID } from "./PlaceSearch";
import { readRecents, setRecents } from "./recents";
import { HOLD_MAX_MS, TOUCH_FALLBACK_MS } from "./use-press-hold";

const stations = baselineDataset.stations;

function noop(): void {}

/** A promise the test settles when it says so. */
function deferred<T>() {
  const handle: { resolve: (value: T) => void; reject: (reason: unknown) => void } = {
    resolve: noop,
    reject: noop,
  };
  const promise = new Promise<T>((resolve, reject) => {
    handle.resolve = resolve;
    handle.reject = reject;
  });
  return { promise, ...handle };
}

const PLACE_A: PlaceSuggestion = {
  id: "g1",
  name: "Sample Place A",
  detail: "Dhaka",
  range: [0, 3],
};
const PLACE_B: PlaceSuggestion = { id: "g2", name: "Sample Place B", detail: "", range: null };

function fakeService(places: readonly PlaceSuggestion[] = [PLACE_A, PLACE_B]) {
  return {
    suggest: vi.fn<PlaceSearchService["suggest"]>(() => Promise.resolve(places)),
    choose: vi.fn<PlaceSearchService["choose"]>(() => Promise.resolve({ lat: 23.8, lng: 90.4 })),
    abandon: vi.fn<PlaceSearchService["abandon"]>(),
  };
}

interface Setup {
  service?: ReturnType<typeof fakeService> | null;
  status?: MapsState["status"];
}

const callbacks = {
  onStation: vi.fn<(station: Station, source: "keyboard" | "pointer") => void>(),
  onPlace:
    vi.fn<(location: Coordinate, place: PlaceSuggestion, source: "keyboard" | "pointer") => void>(),
  onPlaceFailure: vi.fn<() => void>(),
  onEngage: vi.fn<() => void>(),
  onClear: vi.fn<() => void>(),
  load: vi.fn<() => void>(),
};

function tree(state: MapsState): ReactNode {
  return (
    <MapsContext value={state}>
      <PlaceSearch
        stations={stations}
        onStation={callbacks.onStation}
        onPlace={callbacks.onPlace}
        onPlaceFailure={callbacks.onPlaceFailure}
        onEngage={callbacks.onEngage}
        onClear={callbacks.onClear}
      />
    </MapsContext>
  );
}

function stateOf({ service = fakeService(), status = "ready" }: Setup): MapsState {
  return { status, routes: null, places: service, load: callbacks.load };
}

function setup(options: Setup = {}) {
  const view = render(tree(stateOf(options)));
  return {
    ...view,
    update: (next: Setup) => view.rerender(tree(stateOf(next))),
  };
}

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  setRecents([]);
  vi.useFakeTimers();
  for (const fn of Object.values(callbacks)) fn.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function must<T>(node: T | null | undefined): T {
  if (node === null || node === undefined) throw new Error("element missing");
  return node;
}
const box = (): HTMLInputElement =>
  screen.getByRole<HTMLInputElement>("combobox", { name: "Search a place or station" });
const listbox = (): HTMLElement => must(document.querySelector<HTMLElement>("[role=listbox]"));
const options = (): HTMLElement[] => within(listbox()).queryAllByRole("option", { hidden: true });
const names = (): string[] =>
  options().map((option) => option.querySelector(".option__name")?.textContent ?? "");
const feedback = (): HTMLElement =>
  must(document.querySelector<HTMLElement>(".search__feedback output, .empty output"));
const active = (): string | null => box().getAttribute("aria-activedescendant");
const activeName = (): string =>
  document.getElementById(active() ?? "")?.querySelector(".option__name")?.textContent ?? "";
const type = (text: string): void => {
  fireEvent.change(box(), { target: { value: text } });
};
const key = (name: string): void => {
  fireEvent.keyDown(box(), { key: name });
};
function send(target: EventTarget, event: Event): boolean {
  let result = true;
  act(() => {
    result = target.dispatchEvent(event);
  });
  return result;
}
/** Dispatches a keydown at `target` inside act and returns it, so a test can read `defaultPrevented`. */
function keydownOn(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

/** Lets the debounce pass and the answer arrive. */
async function pause(ms = 180): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
/** Types text the Places rules ask for and waits for the answer. */
async function typeAndWait(text: string): Promise<void> {
  type(text);
  await pause();
}

test("the combobox has its role, hidden label, placeholder and a closed popup at rest", () => {
  setup();
  expect(box().getAttribute("aria-autocomplete")).toBe("list");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(box().getAttribute("aria-controls")).toBe(listbox().id);
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  expect(box().getAttribute("autocomplete")).toBe("off");
  expect(box().id).toBe(SEARCH_INPUT_ID);
  expect(box().placeholder).toBe("Search a place or station");
  const label = must(document.querySelector<HTMLLabelElement>(`label[for="${SEARCH_INPUT_ID}"]`));
  expect(label.textContent).toBe("Search a place or station");
  expect(label.className).toBe("visually-hidden");
  expect(listbox().hidden).toBe(true);
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
});

test("typing opens the list, marks the match, makes the first station active and opens the sheet", () => {
  setup();
  type("mir");
  expect(box().getAttribute("aria-expanded")).toBe("true");
  expect(listbox().hidden).toBe(false);
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  const first = must(options()[0]);
  expect(first.querySelector(".option__match")?.textContent).toBe("Mir");
  expect(first.getAttribute("aria-selected")).toBe("true");
  expect(options()[1]?.getAttribute("aria-selected")).toBe("false");
  expect(active()).toBe(first.id);
  expect(first.textContent).toContain("Stop 5 of 16");
  expect(callbacks.onEngage).toHaveBeenCalledWith();
});

test("an alias match lists the station without marking a part of its name", () => {
  setup();
  type("agaragaon");
  expect(names()).toEqual(["Agargaon"]);
  expect(document.querySelector(".option__match")).toBeNull();
});

test("stations are listed up to five, keyed by station id", () => {
  setup();
  type("a");
  expect(options()).toHaveLength(5);
  expect(options().every((option) => option.id.includes("station-"))).toBe(true);
});

test("Stations come first, then Places, and the attribution row follows the list", async () => {
  setup();
  await typeAndWait("mirp");
  expect(callbacks.load).toHaveBeenCalledWith();
  const groups = within(listbox()).getAllByRole("group");
  expect(groups.map((group) => group.getAttribute("aria-labelledby"))).toHaveLength(2);
  expect(within(must(groups[0])).getByText("Stations")).toBeTruthy();
  expect(within(must(groups[1])).getByText("Places")).toBeTruthy();
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10", "Sample Place A", "Sample Place B"]);
  const place = must(options()[2]);
  expect(place.textContent).toContain("Dhaka");
  expect(place.querySelector(".option__match")?.textContent).toBe("Sam");
  expect(options()[3]?.querySelector(".option__sub")).toBeNull();
  const attribution = must(screen.getByText("Google Maps"));
  expect(attribution.className).toBe("search__attr");
  expect(attribution.getAttribute("translate")).toBe("no");
  expect(attribution.getAttribute("role")).toBeNull();
  expect(attribution.hasAttribute("tabindex")).toBe(false);
  expect(attribution.closest("[role=option]")).toBeNull();
  // The row follows the list, outside it, so each group holds only its label and its options.
  expect(listbox().contains(attribution)).toBe(false);
  expect(listbox().nextElementSibling).toBe(attribution);
  for (const group of groups) {
    const label = document.getElementById(group.getAttribute("aria-labelledby") ?? "");
    expect(label?.parentElement).toBe(group);
    const rest = [...group.childNodes].filter((child) => child !== label);
    expect(
      rest.map((child) => (child instanceof Element ? child.getAttribute("role") : child.nodeName)),
    ).toEqual(["option", "option"]);
  }
});

test("the arrows move across both groups, skip the attribution row and wrap", async () => {
  setup();
  await typeAndWait("mirp");
  expect(activeName()).toBe("Mirpur 11");
  const seen: string[] = [];
  for (let step = 0; step < 4; step += 1) {
    key("ArrowDown");
    seen.push(activeName());
  }
  expect(seen).toEqual(["Mirpur 10", "Sample Place A", "Sample Place B", "Mirpur 11"]);
  key("ArrowUp");
  expect(activeName()).toBe("Sample Place B");
  key("ArrowUp");
  expect(activeName()).toBe("Sample Place A");
});

test("a place is never active until the rider moves to it: Enter with only places does nothing", async () => {
  setup();
  await typeAndWait("sample");
  expect(names()).toEqual(["Sample Place A", "Sample Place B"]);
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  expect(send(box(), event)).toBe(true);
  expect(callbacks.onStation).not.toHaveBeenCalled();
  expect(callbacks.onPlace).not.toHaveBeenCalled();
});

test("ArrowDown on a closed list opens it on the first row, ArrowUp on the last; no rows, no change", () => {
  setup();
  type("mir");
  key("Escape");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  callbacks.onEngage.mockClear();
  key("ArrowDown");
  expect(box().getAttribute("aria-expanded")).toBe("true");
  expect(activeName()).toBe("Mirpur 11");
  expect(callbacks.onEngage).toHaveBeenCalledTimes(1);
  key("Escape");
  key("ArrowUp");
  expect(box().getAttribute("aria-expanded")).toBe("true");
  expect(activeName()).toBe("Mirpur 10");
  type("zzz");
  const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
  expect(send(box(), event)).toBe(true);
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("empty text lists nothing: the arrows do nothing", () => {
  setup();
  const event = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
  expect(send(box(), event)).toBe(true);
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("Home, End and the side arrows keep the caret and release the active option", () => {
  setup();
  type("mir");
  for (const name of ["Home", "End", "ArrowLeft", "ArrowRight"]) {
    key("ArrowDown");
    expect(active()).not.toBeNull();
    const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
    expect(send(box(), event)).toBe(true);
    expect(event.defaultPrevented).toBe(false);
    expect(box().hasAttribute("aria-activedescendant")).toBe(false);
    expect(box().getAttribute("aria-expanded")).toBe("true");
  }
});

test("Enter on a station picks it: the text is its name, the list closes, the session ends", () => {
  const service = fakeService();
  setup({ service });
  type("karwan");
  service.abandon.mockClear();
  key("Enter");
  expect(callbacks.onStation).toHaveBeenCalledTimes(1);
  expect(callbacks.onStation.mock.calls[0]?.[0].id).toBe("karwan-bazar");
  expect(callbacks.onStation.mock.calls[0]?.[1]).toBe("keyboard");
  expect(box().value).toBe("Karwan Bazar");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(service.abandon).toHaveBeenCalledWith();
});

test("Enter on a place fetches its location once and reports it; the text is the place name", async () => {
  const service = fakeService();
  setup({ service });
  await typeAndWait("sample");
  key("ArrowDown");
  expect(activeName()).toBe("Sample Place A");
  key("Enter");
  expect(service.choose).toHaveBeenCalledExactlyOnceWith(PLACE_A);
  expect(box().value).toBe("Sample Place A");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  await pause(0);
  expect(callbacks.onPlace).toHaveBeenCalledExactlyOnceWith(
    { lat: 23.8, lng: 90.4 },
    PLACE_A,
    "keyboard",
  );
  // The text came from the pick, not from typing: it asks Places for nothing.
  await pause(1000);
  expect(service.suggest).toHaveBeenCalledTimes(1);
});

test("a place answering after a later choice is dropped", async () => {
  const service = fakeService();
  const answer = deferred<{ lat: number; lng: number }>();
  service.choose.mockReturnValueOnce(answer.promise);
  setup({ service });
  await typeAndWait("sample");
  key("ArrowDown");
  key("Enter");
  type("farm");
  key("Enter");
  await act(async () => {
    answer.resolve({ lat: 1, lng: 2 });
    await Promise.resolve();
  });
  expect(callbacks.onPlace).not.toHaveBeenCalled();
  expect(callbacks.onStation).toHaveBeenCalledTimes(1);
});

test("a late failure after a later choice is dropped too", async () => {
  const service = fakeService();
  const answer = deferred<{ lat: number; lng: number }>();
  service.choose.mockReturnValueOnce(answer.promise);
  setup({ service });
  await typeAndWait("sample");
  key("ArrowDown");
  key("Enter");
  type("farm");
  await act(async () => {
    answer.reject(new Error("late"));
    await Promise.resolve();
  });
  expect(callbacks.onPlaceFailure).not.toHaveBeenCalled();
});

test("a suggestion with no service to choose it fails visibly, not silently", async () => {
  const service = fakeService();
  const view = setup({ service });
  await typeAndWait("sample");
  key("ArrowDown");
  view.update({ service: null });
  key("Enter");
  expect(callbacks.onPlaceFailure).toHaveBeenCalledTimes(1);
});

test("Escape closes the list first, then clears the text, then does nothing", () => {
  const service = fakeService();
  setup({ service });
  type("mir");
  const first = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  expect(send(box(), first)).toBe(false);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  expect(box().value).toBe("mir");
  service.abandon.mockClear();
  key("Escape");
  expect(box().value).toBe("");
  expect(service.abandon).toHaveBeenCalledTimes(1);
  const last = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
  expect(send(box(), last)).toBe(true);
  expect(last.defaultPrevented).toBe(false);
});

test("other keys are left alone", () => {
  setup();
  type("mir");
  const event = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
  expect(send(box(), event)).toBe(true);
  expect(box().getAttribute("aria-expanded")).toBe("true");
});

test("a click on an option chooses it as a pointer pick; a virtual click counts as the keyboard", () => {
  setup();
  type("mir");
  const second = must(options()[1]);
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  expect(send(listbox(), press)).toBe(false);
  fireEvent.click(second, { detail: 1 });
  expect(callbacks.onStation.mock.calls[0]?.[0].id).toBe("mirpur-10");
  expect(callbacks.onStation.mock.calls[0]?.[1]).toBe("pointer");
  expect(box().value).toBe("Mirpur 10");
  type("mir");
  fireEvent.click(must(options()[0]), { detail: 0 });
  expect(callbacks.onStation.mock.calls[1]?.[1]).toBe("keyboard");
});

test("the clear button empties the text, ends the session, closes the list, returns focus and tells the screen", () => {
  const service = fakeService();
  setup({ service });
  type("mir");
  service.abandon.mockClear();
  expect(callbacks.onClear).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(callbacks.onClear).toHaveBeenCalledTimes(1);
  expect(box().value).toBe("");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(document.activeElement).toBe(box());
  expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
  expect(service.abandon).toHaveBeenCalledTimes(1);
});

test("emptying the text by hand ends the session", () => {
  const service = fakeService();
  setup({ service });
  type("mir");
  service.abandon.mockClear();
  type("");
  expect(service.abandon).toHaveBeenCalledTimes(1);
  // Already not asking: blank text ends nothing more.
  type("   ");
  expect(service.abandon).toHaveBeenCalledTimes(1);
});

test("the filled mark follows the text", () => {
  setup();
  const field = must(document.querySelector(".search"));
  expect(field.hasAttribute("data-filled")).toBe(false);
  type("m");
  expect(field.hasAttribute("data-filled")).toBe(true);
});

test("leaving the input closes the list", () => {
  setup();
  type("mir");
  fireEvent.blur(box());
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
});

/** The end of a mouse press as a browser sends it: the pointer ends, then the mouse release, then the click. */
function mouseRelease(target: Element, pointerId = 0): void {
  fireEvent.pointerUp(target, { pointerId });
  fireEvent.mouseUp(target);
  fireEvent.click(target);
}

/** A blur that arrives with a pointer press in progress (the press that blurs the input at its mousedown). */
function pressOutsideThenBlur(): void {
  fireEvent.pointerDown(document.body);
  fireEvent.blur(box());
}

test("a press that blurs the input keeps the list until the press ends, so the control under it does not move", () => {
  setup();
  type("mir");
  pressOutsideThenBlur();
  expect(box().getAttribute("aria-expanded")).toBe("true");
  mouseRelease(document.body);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(box().hasAttribute("aria-activedescendant")).toBe(false);
  type("mir");
  fireEvent.blur(box());
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("a cancelled press ends the wait and closes the list", () => {
  setup();
  type("mir");
  pressOutsideThenBlur();
  fireEvent.pointerCancel(document.body);
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("a modifier key held during the press does not end it; Tab does", () => {
  setup();
  type("mir");
  pressOutsideThenBlur();
  for (const modifier of ["Shift", "Control", "Alt", "Meta", "CapsLock"]) {
    fireEvent.keyDown(document.body, { key: modifier });
    expect(box().getAttribute("aria-expanded")).toBe("true");
  }
  fireEvent.keyDown(document.body, { key: "Tab" });
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("a press that never reports its release leaves the list open until the next key", () => {
  setup();
  type("mir");
  fireEvent.pointerDown(document.body);
  fireEvent.blur(box());
  fireEvent.blur(box());
  expect(box().getAttribute("aria-expanded")).toBe("true");
  fireEvent.keyDown(document.body, { key: "Escape" });
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("a press that ends without a blur, or after focus came back, leaves the list as it is", () => {
  setup();
  type("mir");
  fireEvent.pointerDown(box());
  mouseRelease(box());
  expect(box().getAttribute("aria-expanded")).toBe("true");
  pressOutsideThenBlur();
  fireEvent.focus(box());
  mouseRelease(document.body);
  expect(box().getAttribute("aria-expanded")).toBe("true");
});

test("no match: the empty state names it, Browse all stays after blur, and lists all 16 stations", async () => {
  setup({ service: fakeService([]) });
  await typeAndWait("Nowhere Town");
  const status = feedback();
  expect(status.textContent).toBe("No place or station matches that name.");
  expect(status.querySelector("button")).toBeNull();
  expect(box().getAttribute("aria-expanded")).toBe("false");
  fireEvent.blur(box());
  const browse = screen.getByRole("button", { name: "Browse all 16 stations" });
  expect(status.contains(browse)).toBe(false);
  expect(listbox().contains(browse)).toBe(false);
  callbacks.onEngage.mockClear();
  fireEvent.click(browse);
  expect(box().value).toBe("");
  expect(box().getAttribute("aria-expanded")).toBe("true");
  expect(options()).toHaveLength(16);
  expect(document.activeElement).toBe(box());
  // The list Browse all opens is announced, as a typed list is.
  expect(feedback().textContent).toBe("All 16 stations");
  expect(screen.queryByRole("button", { name: "Browse all 16 stations" })).toBeNull();
  expect(callbacks.onEngage).toHaveBeenCalledTimes(1);
  // Browsing lists stations only: no Places group and no attribution row.
  expect(screen.queryByText("Google Maps")).toBeNull();
});

test("browsing is left by typing, by a pick and by a clear", async () => {
  setup({ service: fakeService([]) });
  await typeAndWait("Nowhere Town");
  fireEvent.click(screen.getByRole("button", { name: "Browse all 16 stations" }));
  expect(options()).toHaveLength(16);
  type("mir");
  expect(options()).toHaveLength(2);
  await typeAndWait("Nowhere Town");
  fireEvent.click(screen.getByRole("button", { name: "Browse all 16 stations" }));
  key("Enter");
  expect(callbacks.onStation).toHaveBeenCalledTimes(1);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  await typeAndWait("Nowhere Town");
  fireEvent.click(screen.getByRole("button", { name: "Browse all 16 stations" }));
  key("Escape");
  key("Escape");
  expect(options()).toHaveLength(0);
});

test("with no match the empty state waits for a Places answer that is on its way", async () => {
  setup();
  type("Nowhere Town");
  expect(screen.queryByRole("button", { name: "Browse all 16 stations" })).toBeNull();
  expect(feedback().textContent).toBe("0 stations");
  await pause();
  expect(names()).toEqual(["Sample Place A", "Sample Place B"]);
  expect(feedback().textContent).toBe("0 stations, 2 places");
});

test("the one polite status announces the counts after each input, and nothing stale", async () => {
  setup({ service: fakeService([PLACE_A]) });
  const status = feedback();
  expect(status.textContent).toBe("");
  type("m");
  expect(feedback()).toBe(status);
  expect(status.textContent).toBe("4 stations");
  type("mir");
  expect(status.textContent).toBe("2 stations");
  await pause();
  expect(status.textContent).toBe("2 stations, 1 place");
  type("mirpur 11");
  expect(status.textContent).toBe("1 station");
  type("");
  expect(status.textContent).toBe("");
  type("   ");
  expect(status.textContent).toBe("");
  type("farm");
  key("Enter");
  expect(status.textContent).toBe("");
  expect(document.querySelectorAll("[role=alert], [aria-live]")).toHaveLength(0);
});

test("keys pressed while an input method is composing are not ours", () => {
  setup();
  type("mir");
  const before = active();
  for (const init of [
    { key: "Enter", isComposing: true },
    { key: "ArrowDown", isComposing: true },
    { key: "Escape", isComposing: true },
    { key: "Process" },
    { key: "Enter", keyCode: 229 },
  ]) {
    const event = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
    expect(send(box(), event)).toBe(true);
  }
  expect(callbacks.onStation).not.toHaveBeenCalled();
  expect(active()).toBe(before);
  expect(box().value).toBe("mir");
  key("Enter");
  expect(callbacks.onStation).toHaveBeenCalledTimes(1);
});

test("no request under three characters, and none for a whole station name", async () => {
  const service = fakeService();
  setup({ service });
  for (const text of ["m", "mi", "  mi  ", "Motijheel", "karwan bazar", "mirpur-11", "Farmagate"]) {
    type(text);
    await pause(1000);
  }
  expect(service.suggest).not.toHaveBeenCalled();
  expect(callbacks.load).not.toHaveBeenCalled();
});

test("three characters ask once, after 180 ms of no typing, with the latest text", async () => {
  const service = fakeService();
  setup({ service });
  type("sam");
  await pause(179);
  expect(service.suggest).not.toHaveBeenCalled();
  type("samp");
  await pause(179);
  type("sampl");
  await pause(179);
  expect(service.suggest).not.toHaveBeenCalled();
  await pause(1);
  expect(service.suggest).toHaveBeenCalledExactlyOnceWith("sampl", DHAKA_AREA);
  expect(callbacks.load).toHaveBeenCalledWith();
  // Nothing more happens by itself.
  await pause(5000);
  expect(service.suggest).toHaveBeenCalledTimes(1);
});

test("a request is asked for again when the text changes, in the same session", async () => {
  const service = fakeService();
  setup({ service });
  await typeAndWait("sam");
  await typeAndWait("sampl");
  expect(service.suggest.mock.calls.map((call) => call[0])).toEqual(["sam", "sampl"]);
  expect(service.abandon).not.toHaveBeenCalled();
});

test("suggestions for older text are never shown when a newer text is waiting", async () => {
  const service = fakeService();
  const answer = deferred<readonly PlaceSuggestion[]>();
  service.suggest.mockReturnValueOnce(answer.promise);
  setup({ service });
  await typeAndWait("sam");
  type("mirp");
  await act(async () => {
    answer.resolve([PLACE_A]);
    await Promise.resolve();
  });
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  expect(screen.queryByText("Google Maps")).toBeNull();
});

test("an answer that arrives after the text changed again is ignored, a failure too", async () => {
  const service = fakeService();
  const answer = deferred<readonly PlaceSuggestion[]>();
  service.suggest.mockReturnValueOnce(answer.promise);
  setup({ service });
  await typeAndWait("sam");
  type("m");
  await act(async () => {
    answer.reject(new Error("late"));
    await Promise.resolve();
  });
  expect(screen.queryByText(copy.searchUnavailable)).toBeNull();
});

test("while the libraries load the rider waits with the stations; the request follows the service", async () => {
  const view = setup({ service: null, status: "loading" });
  type("mirp");
  await pause(1000);
  expect(callbacks.load).toHaveBeenCalledWith();
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  const service = fakeService();
  view.update({ service });
  await pause();
  expect(service.suggest).toHaveBeenCalledExactlyOnceWith("mirp", DHAKA_AREA);
  expect(names()).toContain("Sample Place A");
});

test("a failed request drops the Places group and shows the notice in the status region, with no attribution row", async () => {
  const service = fakeService();
  service.suggest.mockRejectedValueOnce(new Error("secret key=abc"));
  setup({ service });
  await typeAndWait("mirp");
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  const groups = within(listbox()).getAllByRole("group");
  expect(groups).toHaveLength(1);
  expect(within(must(groups[0])).getByText("Stations")).toBeTruthy();
  expect(within(listbox()).queryByText(copy.searchUnavailable)).toBeNull();
  expect(screen.queryByText("Google Maps")).toBeNull();
  // The words are outside the list, in the visible status region that announces them.
  const notice = must(document.querySelector<HTMLElement>("output .notice"));
  expect(notice.textContent).toBe(copy.searchUnavailable);
  expect(notice.closest("output")?.className).toBe("");
  expect(document.body.textContent).not.toContain("secret");
  // Typing again asks again.
  await typeAndWait("mirpu");
  expect(service.suggest).toHaveBeenCalledTimes(2);
  expect(screen.getByText("Google Maps")).toBeTruthy();
});

test("Maps unavailable: station search works, nothing is asked, the notice is shown under the field", async () => {
  const service = fakeService();
  setup({ service, status: "unavailable" });
  const notice = must(document.querySelector<HTMLElement>("output .notice"));
  expect(notice.textContent).toBe(copy.searchUnavailable);
  expect(notice.closest("output")?.className).toBe("");
  type("mirp");
  await pause(1000);
  expect(service.suggest).not.toHaveBeenCalled();
  expect(callbacks.load).not.toHaveBeenCalled();
  // The open list holds stations only; the notice stays visible in the status region, outside it.
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  expect(within(listbox()).getAllByRole("group")).toHaveLength(1);
  expect(within(listbox()).queryByText(copy.searchUnavailable)).toBeNull();
  expect(notice.isConnected).toBe(true);
  expect(notice.textContent).toBe(copy.searchUnavailable);
  expect(notice.closest("output")?.className).toBe("");
  expect(screen.queryByText("Google Maps")).toBeNull();
  // Station choosing still works.
  key("Enter");
  expect(callbacks.onStation).toHaveBeenCalledTimes(1);
});

test("with Places not asked (offline) the empty state names stations only, and the notice shows the offline icon", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  setup({ service: fakeService([]) });
  type("Nowhere Town");
  expect(document.querySelector(".empty__title")?.textContent).toBe(
    "No station matches that name.",
  );
  const chip = must(document.querySelector("output .notice .notice__chip svg"));
  expect([...chip.querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual(
    wifiOff.map(([, attributes]) => attributes["d"]),
  );
});

test("online but Places unavailable: the notice keeps the search icon", async () => {
  const service = fakeService();
  service.suggest.mockRejectedValueOnce(new Error("failed"));
  setup({ service });
  await typeAndWait("Nowhere Town");
  const chip = must(document.querySelector("output .notice .notice__chip svg"));
  expect([...chip.querySelectorAll("path")].map((path) => path.getAttribute("d"))).toEqual(
    search.filter(([tag]) => tag === "path").map(([, attributes]) => attributes["d"]),
  );
});

test("offline, a notice about the connection stands and nothing is asked", () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const service = fakeService();
  setup({ service });
  expect(screen.getByText(copy.searchNoConnection)).toBeTruthy();
  type("mirp");
  expect(service.suggest).not.toHaveBeenCalled();
  // The connection's words stay visible outside the list, and the list holds stations only.
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  expect(within(listbox()).getAllByRole("group")).toHaveLength(1);
  expect(within(listbox()).queryByText(copy.searchUnavailable)).toBeNull();
  const notice = must(document.querySelector<HTMLElement>("output .notice"));
  expect(notice.textContent).toBe(copy.searchNoConnection);
  expect(notice.closest("output")?.className).toBe("");
});

test("online and available: the status region is empty and takes no room", () => {
  setup();
  const region = must(document.querySelector<HTMLElement>("output.visually-hidden"));
  expect(region.textContent).toBe("");
});

test("the slash key focuses the field from outside a text field, and leaves a text field alone", () => {
  render(
    <>
      <button type="button">elsewhere</button>
      <input aria-label="other field" />
      <textarea aria-label="notes" />
      <select aria-label="pick">
        <option>a</option>
      </select>
    </>,
  );
  setup();
  const slash = { key: "/" };
  const button = screen.getByRole("button", { name: "elsewhere" });
  const prevented = keydownOn(button, slash);
  expect(prevented.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(box());
  for (const label of ["other field", "notes", "pick"]) {
    const field = screen.getByLabelText(label);
    act(() => field.focus());
    const event = keydownOn(field, slash);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field);
  }
  // From the page itself, and from the document (not an element at all).
  act(() => document.body.focus());
  expect(keydownOn(document.body, slash).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(box());
  act(() => box().blur());
  expect(keydownOn(document, slash).defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(box());
});

test("a browser without scrollIntoView still moves the active option and opens the list", () => {
  const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  try {
    setup();
    type("mir");
    key("ArrowDown");
    expect(activeName()).toBe("Mirpur 10");
    expect(box().getAttribute("aria-expanded")).toBe("true");
  } finally {
    if (original !== undefined)
      Object.defineProperty(Element.prototype, "scrollIntoView", original);
  }
});

test("opening the list scrolls the field with its list into view, and the active option into the list", () => {
  const scrolled: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function scroll(
    this: Element,
    arg?: boolean | ScrollIntoViewOptions,
  ) {
    scrolled.push(`${this.className}|${this.id}:${JSON.stringify(arg)}`);
  });
  setup();
  type("mir");
  expect(scrolled.some((entry) => entry.startsWith("search-block|"))).toBe(true);
  expect(scrolled.some((entry) => entry.includes("station-mirpur-11"))).toBe(true);
  expect(scrolled.every((entry) => entry.endsWith('{"block":"nearest"}'))).toBe(true);
});

test("StrictMode runs the effects twice and still asks once per text", async () => {
  const service = fakeService();
  render(<StrictMode>{tree(stateOf({ service }))}</StrictMode>);
  await typeAndWait("sampl");
  expect(service.suggest).toHaveBeenCalledTimes(1);
});

test("the field uses no network, no inline style and no style attribute", async () => {
  const fetchSpy = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchSpy);
  setup();
  await typeAndWait("mirp");
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(document.querySelector("style, [style]")).toBeNull();
  vi.unstubAllGlobals();
});

test("a query that drops under three characters, or becomes a whole station name, ends the session", async () => {
  const service = fakeService();
  setup({ service });
  await typeAndWait("karwan");
  service.abandon.mockClear();
  type("ka");
  expect(service.abandon).toHaveBeenCalledTimes(1);
  await typeAndWait("karwan");
  service.abandon.mockClear();
  type("Karwan Bazar");
  expect(service.abandon).toHaveBeenCalledTimes(1);
  await typeAndWait("karwan");
  service.abandon.mockClear();
  type("---");
  expect(service.abandon).toHaveBeenCalledTimes(1);
});

test("a blur does not end the session: the click that chooses an option comes after it", async () => {
  const service = fakeService();
  setup({ service });
  await typeAndWait("sample");
  service.abandon.mockClear();
  fireEvent.blur(box());
  expect(service.abandon).not.toHaveBeenCalled();
});

test("the session ends when the field goes", async () => {
  const service = fakeService();
  const view = setup({ service });
  await typeAndWait("sample");
  service.abandon.mockClear();
  view.unmount();
  expect(service.abandon).toHaveBeenCalledWith();
});

test("a failed request with no station to list still shows the warning, under the field", async () => {
  const service = fakeService();
  service.suggest.mockRejectedValueOnce(new Error("secret key=abc"));
  setup({ service });
  await typeAndWait("Nowhere Town");
  expect(box().getAttribute("aria-expanded")).toBe("false");
  const region = must(document.querySelector<HTMLElement>("output .notice"));
  expect(region.textContent).toBe(copy.searchUnavailable);
  expect(region.closest("output")?.className).toBe("");
  expect(document.querySelector(".empty")?.textContent).toContain("No station matches that name.");
  expect(document.body.textContent).not.toContain("secret");
  // The next text asks again and the warning goes.
  await typeAndWait("Nowhere Tow");
  expect(service.suggest).toHaveBeenCalledTimes(2);
  expect(document.querySelector("output .notice")).toBeNull();
});

/** Types text that asks Places and lets the pause pass; the answer waits until the test settles it. */
async function typeWithPlacesPending(text: string) {
  const service = fakeService();
  const answer = deferred<readonly PlaceSuggestion[]>();
  service.suggest.mockReturnValueOnce(answer.promise);
  setup({ service });
  type(text);
  await pause(180);
  return answer;
}

test("places that arrive during a press wait for its release, so the control under the pointer does not move", async () => {
  const answer = await typeWithPlacesPending("mirp");
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  fireEvent.pointerDown(document.body);
  fireEvent.blur(box());
  await act(async () => {
    answer.resolve([PLACE_A, PLACE_B]);
    await Promise.resolve();
  });
  // The press is still on: the list is as it was.
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  expect(screen.queryByText("Google Maps")).toBeNull();
  mouseRelease(document.body);
  fireEvent.focus(box());
  key("ArrowDown");
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10", "Sample Place A", "Sample Place B"]);
});

test("places that arrived before a press stay in the list through it", async () => {
  setup();
  await typeAndWait("mirp");
  expect(names()).toHaveLength(4);
  fireEvent.pointerDown(document.body);
  expect(names()).toHaveLength(4);
  mouseRelease(document.body);
  expect(names()).toHaveLength(4);
});

test("the pause is counted from the last keystroke: a request follows the library at once, without a second pause", async () => {
  const service = fakeService();
  const view = setup({ service: null, status: "loading" });
  type("sample");
  // The pause passes while Maps is still loading: nothing can be asked yet.
  await pause(1000);
  expect(service.suggest).not.toHaveBeenCalled();
  view.update({ service });
  // No further 180 ms: the request is made as the library arrives.
  await act(async () => {
    await Promise.resolve();
  });
  expect(service.suggest).toHaveBeenCalledExactlyOnceWith("sample", DHAKA_AREA);
});

test("typing back to an earlier text starts a new pause, not an instant request", async () => {
  const service = fakeService();
  setup({ service });
  await typeAndWait("sample");
  expect(service.suggest).toHaveBeenCalledTimes(1);
  type("samples");
  type("sample");
  expect(service.suggest).toHaveBeenCalledTimes(1);
  await pause(179);
  expect(service.suggest).toHaveBeenCalledTimes(1);
  await pause(1);
  expect(service.suggest).toHaveBeenCalledTimes(2);
});

/** A press is in progress and places have arrived meanwhile: the list still shows what it showed at the press. */
async function pressWithPlacesWaiting(): Promise<void> {
  const answer = await typeWithPlacesPending("mirp");
  fireEvent.pointerDown(document.body);
  await act(async () => {
    answer.resolve([PLACE_A, PLACE_B]);
    await Promise.resolve();
  });
}

test("a pointer that ends with no mouse events lets the list go only after the fallback, which is longer than a task", async () => {
  await pressWithPlacesWaiting();
  fireEvent.pointerUp(document.body);
  await pause(0);
  expect(names()).toHaveLength(2);
  await pause(TOUCH_FALLBACK_MS - 1);
  expect(names()).toHaveLength(2);
  await pause(1);
  expect(names()).toHaveLength(4);
});

test("a context menu that swallows the release lets the list go", async () => {
  await pressWithPlacesWaiting();
  expect(names()).toHaveLength(2);
  fireEvent.contextMenu(document.body);
  expect(names()).toHaveLength(4);
});

test("the window losing focus, or the page being hidden, lets the list go; a visibility change that keeps it visible does not", async () => {
  await pressWithPlacesWaiting();
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  fireEvent(document, new Event("visibilitychange"));
  expect(names()).toHaveLength(2);
  visibility.mockReturnValue("hidden");
  fireEvent(document, new Event("visibilitychange"));
  expect(names()).toHaveLength(4);
  visibility.mockRestore();
  cleanup();
  await pressWithPlacesWaiting();
  fireEvent(window, new Event("blur"));
  expect(names()).toHaveLength(4);
});

test("new text ends a hold even with no release: the list follows the text, not the press", async () => {
  await pressWithPlacesWaiting();
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  type("mirpur 11");
  expect(names()).toEqual(["Mirpur 11"]);
});

test("places held back never turn into a false No match, and the status counts what the list shows", async () => {
  const answer = await typeWithPlacesPending("Nowhere Town");
  expect(document.querySelector(".empty")).toBeNull();
  fireEvent.pointerDown(document.body);
  await act(async () => {
    answer.resolve([PLACE_A, PLACE_B]);
    await Promise.resolve();
  });
  // Held: still no list, and no "no match" claim while results are waiting behind the press.
  expect(document.querySelector(".empty")).toBeNull();
  expect(feedback().textContent).not.toContain("No station matches");
  expect(feedback().textContent).toBe("0 stations");
  mouseRelease(document.body);
  fireEvent.focus(box());
  expect(feedback().textContent).toBe("0 stations, 2 places");
  expect(document.querySelector(".empty")).toBeNull();
});

test("an empty answer that arrives during a press shows its empty state only after the press, so nothing moves under the pointer", async () => {
  const answer = await typeWithPlacesPending("Nowhere Town");
  fireEvent.pointerDown(document.body);
  await act(async () => {
    answer.resolve([]);
    await Promise.resolve();
  });
  expect(document.querySelector(".empty")).toBeNull();
  expect(feedback().textContent).toBe("0 stations");
  mouseRelease(document.body);
  expect(document.querySelector(".empty")?.textContent).toContain(
    "No place or station matches that name.",
  );
});

test("nothing moves until the click after a press has run its handlers, then the list goes", async () => {
  const answer = await typeWithPlacesPending("mirp");
  const control = document.createElement("button");
  const rowsAtClick: number[] = [];
  control.addEventListener("click", () => rowsAtClick.push(names().length));
  document.body.append(control);
  fireEvent.pointerDown(control, { pointerId: 1 });
  fireEvent.blur(box());
  await act(async () => {
    answer.resolve([PLACE_A, PLACE_B]);
    await Promise.resolve();
  });
  fireEvent.pointerUp(control, { pointerId: 1 });
  fireEvent.mouseUp(control);
  // The mouse release alone moves nothing: the click is still to come.
  expect(names()).toHaveLength(2);
  expect(box().getAttribute("aria-expanded")).toBe("true");
  fireEvent.click(control);
  expect(rowsAtClick).toEqual([2]);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  control.remove();
});

test("a mouse release with no click (a drag off the control) lets the list go after the fallback", async () => {
  await pressWithPlacesWaiting();
  fireEvent.pointerUp(document.body);
  fireEvent.mouseUp(document.body);
  expect(names()).toHaveLength(2);
  await pause(TOUCH_FALLBACK_MS);
  expect(names()).toHaveLength(4);
});

test("with two fingers down, one finger's release does not end the hold, and the second finger takes no new snapshot", async () => {
  const answer = await typeWithPlacesPending("mirp");
  fireEvent.pointerDown(document.body, { pointerId: 1 });
  await act(async () => {
    answer.resolve([PLACE_A, PLACE_B]);
    await Promise.resolve();
  });
  // The second finger arrives after places did: it must not retake the snapshot.
  fireEvent.pointerDown(document.body, { pointerId: 2 });
  expect(names()).toHaveLength(2);
  fireEvent.pointerUp(document.body, { pointerId: 1 });
  expect(names()).toHaveLength(2);
  await pause(TOUCH_FALLBACK_MS);
  expect(names()).toHaveLength(2);
  mouseRelease(document.body, 2);
  expect(names()).toHaveLength(4);
});

test("a modifier key does not end a hold; any other key does", async () => {
  await pressWithPlacesWaiting();
  for (const modifier of ["Shift", "Control", "Alt", "Meta", "AltGraph", "CapsLock", "Fn"]) {
    fireEvent.keyDown(document.body, { key: modifier });
    expect(names()).toHaveLength(2);
  }
  fireEvent.keyDown(document.body, { key: "a" });
  expect(names()).toHaveLength(4);
});

test("the fallback timer goes with the field: nothing is left to fire after it unmounts", async () => {
  await pressWithPlacesWaiting();
  fireEvent.pointerUp(document.body);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
});

test("a new press cancels the fallback of the one before", async () => {
  await pressWithPlacesWaiting();
  fireEvent.pointerUp(document.body);
  fireEvent.pointerDown(document.body);
  await pause(TOUCH_FALLBACK_MS * 2);
  expect(names()).toHaveLength(2);
  mouseRelease(document.body);
  expect(names()).toHaveLength(4);
});

test("places going unavailable or the connection dropping during a press change nothing on screen until the release", async () => {
  const service = fakeService();
  const view = setup({ service });
  await typeAndWait("mirp");
  fireEvent.pointerDown(document.body);
  view.update({ service, status: "unavailable" });
  expect(document.querySelector("output .notice")).toBeNull();
  expect(names()).toHaveLength(4);
  mouseRelease(document.body);
  expect(document.querySelector("output .notice, [role=listbox] .notice")).not.toBeNull();
  cleanup();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  const second = setup({ service });
  await typeAndWait("mirp");
  fireEvent.pointerDown(document.body);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  second.update({ service });
  expect(screen.queryByText(copy.searchNoConnection)).toBeNull();
  mouseRelease(document.body);
  expect(screen.getByText(copy.searchNoConnection)).toBeTruthy();
});

test("a key during a hold acts on the live list, never on rows that were only held", async () => {
  await pressWithPlacesWaiting();
  expect(names()).toEqual(["Mirpur 11", "Mirpur 10"]);
  key("ArrowUp");
  // From the first row, ArrowUp wraps to the last of the live list (a place), not of the held one.
  expect(activeName()).toBe("Sample Place B");
});

test("a blur that came with a press still closes the list when the window loses focus", async () => {
  await pressWithPlacesWaiting();
  fireEvent.blur(box());
  expect(box().getAttribute("aria-expanded")).toBe("true");
  fireEvent(window, new Event("blur"));
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("a pointer whose up and cancel were lost cannot freeze the list: a later full tap lets it go", async () => {
  await pressWithPlacesWaiting();
  // A second contact the browser never reported ending, then a whole tap.
  fireEvent.pointerDown(document.body, { pointerId: 9 });
  fireEvent.pointerUp(document.body, { pointerId: 0 });
  await pause(TOUCH_FALLBACK_MS);
  expect(names()).toHaveLength(2);
  fireEvent.mouseUp(document.body);
  fireEvent.click(document.body);
  expect(names()).toHaveLength(4);
});

test("a hold ends at the cap whatever else is going on, with its deferred close", async () => {
  await pressWithPlacesWaiting();
  fireEvent.blur(box());
  fireEvent.pointerDown(document.body, { pointerId: 9 });
  await pause(HOLD_MAX_MS - 1);
  expect(names()).toHaveLength(2);
  expect(box().getAttribute("aria-expanded")).toBe("true");
  await pause(1);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(vi.getTimerCount()).toBe(0);
});

test("the cap timer is cleared by a release and by unmounting", async () => {
  await pressWithPlacesWaiting();
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  mouseRelease(document.body);
  expect(vi.getTimerCount()).toBe(0);
  cleanup();
  await pressWithPlacesWaiting();
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
});

test("the deferred close runs on every end: the fallback, a context menu and a hidden page", async () => {
  await pressWithPlacesWaiting();
  fireEvent.blur(box());
  fireEvent.pointerUp(document.body);
  expect(box().getAttribute("aria-expanded")).toBe("true");
  await pause(TOUCH_FALLBACK_MS);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  cleanup();
  await pressWithPlacesWaiting();
  fireEvent.blur(box());
  fireEvent.contextMenu(document.body);
  expect(box().getAttribute("aria-expanded")).toBe("false");
  cleanup();
  await pressWithPlacesWaiting();
  fireEvent.blur(box());
  const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  try {
    fireEvent(document, new Event("visibilitychange"));
    expect(box().getAttribute("aria-expanded")).toBe("false");
  } finally {
    visibility.mockRestore();
  }
});

test("one finger's cancelled pointer does not end the hold while another is down", async () => {
  await pressWithPlacesWaiting();
  fireEvent.pointerDown(document.body, { pointerId: 2 });
  fireEvent.pointerCancel(document.body, { pointerId: 2 });
  expect(names()).toHaveLength(2);
  fireEvent.pointerCancel(document.body, { pointerId: 0 });
  expect(names()).toHaveLength(4);
});

test("one finger lifting with its mouse release while another is down does not start the fallback", async () => {
  await pressWithPlacesWaiting();
  fireEvent.pointerDown(document.body, { pointerId: 2 });
  fireEvent.pointerUp(document.body, { pointerId: 0 });
  fireEvent.mouseUp(document.body);
  await pause(TOUCH_FALLBACK_MS);
  expect(names()).toHaveLength(2);
  // The second finger lifts: its release ends the hold.
  mouseRelease(document.body, 2);
  expect(names()).toHaveLength(4);
});

test("a control that stops the click is released by the fallback, not the click", async () => {
  await pressWithPlacesWaiting();
  const stopper = document.createElement("button");
  stopper.addEventListener("click", (event) => event.stopPropagation());
  document.body.append(stopper);
  fireEvent.pointerUp(stopper);
  fireEvent.mouseUp(stopper);
  fireEvent.click(stopper);
  await pause(TOUCH_FALLBACK_MS - 1);
  expect(names()).toHaveLength(2);
  await pause(1);
  expect(names()).toHaveLength(4);
  stopper.remove();
});

test("a click with no pointer down (Space or Enter on a control) changes nothing and starts no timer", async () => {
  setup();
  await typeAndWait("mirp");
  const before = vi.getTimerCount();
  const rows = names();
  fireEvent.click(document.body);
  expect(vi.getTimerCount()).toBe(before);
  expect(names()).toEqual(rows);
});

test("the first focus of the field asks for Google online, and nothing offline", () => {
  setup({ status: "idle" });
  fireEvent.focus(box());
  expect(callbacks.load).toHaveBeenCalledWith();
  cleanup();
  callbacks.load.mockReset();
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  setup({ status: "idle" });
  fireEvent.focus(box());
  expect(callbacks.load).not.toHaveBeenCalled();
});

const groupLabels = (): string[] =>
  within(listbox())
    .queryAllByRole("group")
    .map(
      (group) =>
        document.getElementById(group.getAttribute("aria-labelledby") ?? "")?.textContent ?? "",
    );

test("focus on the empty field lists the recent stations, newest first, with no option active", () => {
  setRecents([stationId("agargaon"), stationId("motijheel")]);
  setup();
  fireEvent.focus(box());
  expect(box().getAttribute("aria-expanded")).toBe("true");
  expect(groupLabels()).toEqual(["Recent stations"]);
  expect(names()).toEqual(["Agargaon", "Motijheel"]);
  expect(options()[0]?.textContent).toContain("Stop 9 of 16");
  expect(active()).toBeNull();
  // No attribution row: recents are stations, our own data.
  expect(document.querySelector(".search__attr")).toBeNull();
  // Enter with nothing active picks nothing.
  key("Enter");
  expect(callbacks.onStation).not.toHaveBeenCalled();
});

test("with no recents, focus opens nothing", () => {
  setup();
  fireEvent.focus(box());
  expect(box().getAttribute("aria-expanded")).toBe("false");
  expect(options()).toHaveLength(0);
});

test("the arrows and Enter pick a recent; it moves to the front", () => {
  setRecents([stationId("agargaon"), stationId("motijheel")]);
  setup();
  fireEvent.focus(box());
  key("ArrowDown");
  key("ArrowDown");
  expect(activeName()).toBe("Motijheel");
  key("Enter");
  expect(callbacks.onStation.mock.calls[0]?.[0].id).toBe("motijheel");
  expect(callbacks.onStation.mock.calls[0]?.[1]).toBe("keyboard");
  expect(box().value).toBe("Motijheel");
  expect(readRecents()).toEqual(["motijheel", "agargaon"]);
});

test("a station picked from typed text is remembered; a place is not", async () => {
  setup();
  type("farm");
  key("Enter");
  expect(readRecents()).toEqual(["farmgate"]);
  await typeAndWait("mirp");
  fireEvent.click(must(options().find((option) => option.textContent.includes("Sample Place A"))));
  await pause();
  expect(callbacks.onPlace).toHaveBeenCalledTimes(1);
  expect(readRecents()).toEqual(["farmgate"]);
});

test("typing replaces recents with matches; emptying the text, or the clear button, shows them again", () => {
  setRecents([stationId("agargaon")]);
  setup();
  fireEvent.focus(box());
  type("mir");
  expect(groupLabels()).toEqual(["Stations"]);
  type("");
  expect(groupLabels()).toEqual(["Recent stations"]);
  type("mir");
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(groupLabels()).toEqual(["Recent stations"]);
  expect(names()).toEqual(["Agargaon"]);
});

test("a recent cleared elsewhere on this page leaves the open list", () => {
  setRecents([stationId("agargaon")]);
  setup();
  fireEvent.focus(box());
  expect(names()).toEqual(["Agargaon"]);
  act(() => setRecents([]));
  expect(box().getAttribute("aria-expanded")).toBe("false");
});

test("focus that opens the recents opens the sheet as typing does; no recents, no change", () => {
  setup();
  fireEvent.focus(box());
  expect(callbacks.onEngage).not.toHaveBeenCalled();
  fireEvent.blur(box());
  act(() => setRecents([stationId("agargaon")]));
  fireEvent.focus(box());
  expect(callbacks.onEngage).toHaveBeenCalledTimes(1);
});

test("leaving ends Browse all: the next focus shows the recents, not every station", async () => {
  setRecents([stationId("agargaon")]);
  setup({ service: fakeService([]) });
  await typeAndWait("Nowhere Town");
  fireEvent.click(screen.getByRole("button", { name: "Browse all 16 stations" }));
  expect(options()).toHaveLength(16);
  fireEvent.blur(box());
  fireEvent.focus(box());
  expect(groupLabels()).toEqual(["Recent stations"]);
  expect(names()).toEqual(["Agargaon"]);
});

test("the polite status names the recents when focus opens them, and every station on Browse all", async () => {
  setRecents([stationId("agargaon"), stationId("motijheel")]);
  setup({ service: fakeService([]) });
  expect(feedback().textContent).toBe("");
  fireEvent.focus(box());
  expect(feedback().textContent).toBe("2 recent stations");
  act(() => setRecents([stationId("agargaon")]));
  expect(feedback().textContent).toBe("1 recent station");
  fireEvent.blur(box());
  expect(feedback().textContent).toBe("");
  await typeAndWait("Nowhere Town");
  fireEvent.click(screen.getByRole("button", { name: "Browse all 16 stations" }));
  expect(feedback().textContent).toBe("All 16 stations");
});
