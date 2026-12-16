import { afterEach, expect, test, vi } from "vitest";

import { keepFocusInView } from "./keep-focus-in-view";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

/** A panel holding the content scroller, a button in the content and one outside it, with the keeper attached. */
function sheet() {
  const panel = document.createElement("main");
  const content = document.createElement("div");
  content.tabIndex = -1;
  const inside = document.createElement("button");
  const outside = document.createElement("button");
  content.append(inside);
  panel.append(outside, content);
  document.body.append(panel);
  const seen: Element[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function record(
    this: HTMLElement,
  ) {
    seen.push(this);
  });
  // The scroller's box is 0 to 490; content sits inside it until a test scrolls it away.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 0, 490),
  );
  const detach = keepFocusInView(panel, content);
  return { panel, content, inside, outside, seen, detach };
}

function transition(
  target: Element,
  type: "transitionrun" | "transitionend" | "transitioncancel",
  propertyName = "height",
): void {
  const event = new Event(type, { bubbles: true });
  Object.assign(event, { propertyName });
  target.dispatchEvent(event);
}

/** One height change of the sheet: its start and its end. */
function resize(panel: Element, propertyName = "height"): void {
  transition(panel, "transitionrun", propertyName);
  transition(panel, "transitionend", propertyName);
}

/** The rider scrolls the content so the element sits above the scroller's box. */
function scrolledAway(content: HTMLElement, element: HTMLElement): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
    this: HTMLElement,
  ) {
    return this === element ? new DOMRect(0, -300, 0, 40) : new DOMRect(0, 0, 0, 490);
  });
  content.dispatchEvent(new Event("scroll"));
}

test("planning#301 when the sheet's height change ends, focused content in view is scrolled into its visible part", () => {
  const { panel, inside, seen } = sheet();
  inside.focus();
  resize(panel);
  expect(seen).toEqual([inside]);
});

test("planning#301 another property, a child's transition, the scroller or focus outside the content scroll nothing", () => {
  const { panel, content, inside, outside, seen } = sheet();
  inside.focus();
  resize(panel, "box-shadow");
  resize(inside);
  content.focus();
  resize(panel);
  inside.focus();
  outside.focus();
  resize(panel);
  expect(seen).toEqual([]);
});

test("planning#301 focus that moves into the content during the height change is scrolled into view", () => {
  const { panel, inside, seen } = sheet();
  transition(panel, "transitionrun");
  inside.focus();
  transition(panel, "transitionend");
  expect(seen).toEqual([inside]);
});

test("planning#301 a rider who scrolled away from the focused element keeps their place when the sheet resizes", () => {
  const { panel, content, inside, seen } = sheet();
  inside.focus();
  scrolledAway(content, inside);
  resize(panel);
  expect(seen).toEqual([]);
});

test("planning#301 a scroll while the sheet resizes is the resize's, not the rider's; a cancel ends the resize", () => {
  const { panel, content, inside, seen } = sheet();
  inside.focus();
  transition(panel, "transitionrun");
  scrolledAway(content, inside);
  transition(panel, "transitionend");
  expect(seen).toEqual([inside]);
  seen.length = 0;
  transition(panel, "transitionrun");
  transition(panel, "transitioncancel");
  scrolledAway(content, inside);
  resize(panel);
  expect(seen).toEqual([]);
});

test("planning#301 detaching removes every listener", () => {
  const { panel, content, inside, seen, detach } = sheet();
  inside.focus();
  detach();
  scrolledAway(content, inside);
  transition(panel, "transitioncancel");
  resize(panel);
  expect(seen).toEqual([]);
});
