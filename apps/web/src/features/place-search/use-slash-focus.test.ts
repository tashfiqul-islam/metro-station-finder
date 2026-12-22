import { cleanup, renderHook } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { useSlashFocus } from "./use-slash-focus";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function setup() {
  const input = document.createElement("input");
  const other = document.createElement("button");
  const editable = document.createElement("div");
  editable.contentEditable = "true";
  document.body.append(input, other, editable);
  const view = renderHook(() => useSlashFocus({ current: input }));
  return { input, other, editable, view };
}

function press(target: EventTarget, init: KeyboardEventInit): KeyboardEvent {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

test("planning#334 '/' outside a text field focuses the field and is not typed", () => {
  const { input, other } = setup();
  const event = press(other, { key: "/" });
  expect(event.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(input);
});

test("planning#334 '/' with a modifier, in a text field or already handled is left alone", () => {
  const { input, other, editable } = setup();
  for (const modifier of ["ctrlKey", "metaKey", "altKey"] as const) {
    expect(press(other, { key: "/", [modifier]: true }).defaultPrevented).toBe(false);
  }
  expect(press(editable, { key: "/" }).defaultPrevented).toBe(false);
  const handled = new KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true });
  handled.preventDefault();
  other.dispatchEvent(handled);
  expect(press(other, { key: "a" }).defaultPrevented).toBe(false);
  expect(document.activeElement).not.toBe(input);
});

test("planning#334 the listener goes with the hook", () => {
  const { input, other, view } = setup();
  view.unmount();
  expect(press(other, { key: "/" }).defaultPrevented).toBe(false);
  expect(document.activeElement).not.toBe(input);
});
