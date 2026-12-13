import { afterEach, expect, test, vi } from "vitest";

import { revealOption } from "./reveal-option";

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

test("revealOption scrolls the named option the least needed", () => {
  const option = document.createElement("div");
  option.id = "opt";
  document.body.append(option);
  const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
  revealOption("opt");
  expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
});

test("revealOption skips a missing option and a browser without scrollIntoView", () => {
  const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
  expect(() => revealOption("absent")).not.toThrow();
  const option = document.createElement("div");
  option.id = "opt";
  document.body.append(option);
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  try {
    expect(() => revealOption("opt")).not.toThrow();
  } finally {
    if (original !== undefined)
      Object.defineProperty(Element.prototype, "scrollIntoView", original);
  }
});
