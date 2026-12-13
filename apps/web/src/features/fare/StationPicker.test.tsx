import { baselineDataset } from "@metro/core";
import type { Station } from "@metro/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { StationPicker } from "./StationPicker";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const { stations } = baselineDataset;

function mount() {
  const onChoose = vi.fn<(station: Station) => void>();
  const onClose = vi.fn<() => void>();
  render(<StationPicker label="From" stations={stations} onChoose={onChoose} onClose={onClose} />);
  return { onChoose, onClose };
}

const combo = (): HTMLElement => screen.getByRole("combobox", { name: "Choose the From station" });
const active = (): string | null | undefined =>
  document
    .getElementById(combo().getAttribute("aria-activedescendant") ?? "")
    ?.querySelector(".option__name")?.textContent;
const key = (name: string) => fireEvent.keyDown(combo(), { key: name });

test("planning#190 the picker lists all 16 stations with focus in its field, the first one active", () => {
  mount();
  expect(document.activeElement).toBe(combo());
  expect(screen.getByRole("listbox", { name: "Stations" }).id).toBe(
    combo().getAttribute("aria-controls"),
  );
  expect(screen.getAllByRole("option")).toHaveLength(16);
  expect(active()).toBe("Uttara North");
});

test("planning#190 the arrow keys move the active station and wrap at both ends", () => {
  const { onChoose } = mount();
  key("ArrowUp");
  expect(active()).toBe("Motijheel");
  key("ArrowDown");
  expect(active()).toBe("Uttara North");
  key("ArrowDown");
  expect(active()).toBe("Uttara Center");
  key("Enter");
  expect(onChoose).toHaveBeenCalledWith(stations[1]);
});

test("planning#190 ArrowUp from the first option wraps to the last and scrolls it into the list", () => {
  const scrolled: string[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function scroll(
    this: Element,
    arg?: boolean | ScrollIntoViewOptions,
  ) {
    scrolled.push(
      `${this.querySelector(".option__name")?.textContent ?? ""}:${JSON.stringify(arg)}`,
    );
  });
  try {
    mount();
    key("ArrowUp");
    expect(active()).toBe("Motijheel");
    expect(scrolled.at(-1)).toBe('Motijheel:{"block":"nearest"}');
  } finally {
    vi.restoreAllMocks();
  }
});

test("planning#190 leaving the field does not close the picker (a phone keyboard dismissed blurs it)", () => {
  const { onClose } = mount();
  fireEvent.blur(combo());
  expect(onClose).not.toHaveBeenCalled();
});

test("planning#190 the typed part of a name is marked, and an alias matches without a mark", () => {
  mount();
  fireEvent.change(combo(), { target: { value: "mirpur 1" } });
  expect([...document.querySelectorAll(".option__match")].map((node) => node.textContent)).toEqual([
    "Mirpur 1",
    "Mirpur 1",
  ]);
  fireEvent.change(combo(), { target: { value: "kawran" } });
  expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
    "12Karwan BazarStop 12 of 16",
  ]);
  expect(document.querySelector(".option__match")).toBeNull();
});

test("planning#190 no match: no option, no active station, Enter and the arrows do nothing", () => {
  const { onChoose, onClose } = mount();
  fireEvent.change(combo(), { target: { value: "zzz" } });
  expect(screen.queryAllByRole("option")).toHaveLength(0);
  expect(screen.getByText("No station matches that name.").tagName).toBe("OUTPUT");
  expect(combo().hasAttribute("aria-activedescendant")).toBe(false);
  key("ArrowDown");
  key("ArrowUp");
  key("Enter");
  expect(onChoose).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});

test("planning#190 other keys keep their meaning, and a press on the list keeps focus in the field", () => {
  const { onClose } = mount();
  const home = new KeyboardEvent("keydown", { key: "Home", bubbles: true, cancelable: true });
  combo().dispatchEvent(home);
  expect(home.defaultPrevented).toBe(false);
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  screen.getByRole("listbox").dispatchEvent(press);
  expect(press.defaultPrevented).toBe(true);
  key("Escape");
  expect(onClose).toHaveBeenCalledTimes(1);
});
