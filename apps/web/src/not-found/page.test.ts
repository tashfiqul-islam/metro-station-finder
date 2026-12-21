import { expect, test, vi } from "vitest";

import { NARROW_QUERY, sceneViewBox, startNotFoundPage } from "./page";
import type { PageWindow } from "./page";

/** The page's two elements, on a fresh document body. */
function page(): { scene: Element; back: HTMLButtonElement } {
  document.body.innerHTML =
    '<svg id="scene" viewBox="0 0 1600 1000"></svg><button id="back" type="button">Go back</button>';
  const scene = document.getElementById("scene");
  const back = document.getElementById("back");
  if (scene === null || !(back instanceof HTMLButtonElement)) throw new Error("fixture");
  return { scene, back };
}

/** A window with a narrow query that can change, a history of `length` entries and a location. */
function fakeWindow(narrow: boolean, length: number) {
  const listeners: (() => void)[] = [];
  const query = {
    matches: narrow,
    addEventListener: (_type: string, listener: () => void) => void listeners.push(listener),
  };
  const back = vi.fn<() => void>();
  const assign = vi.fn<(url: string) => void>();
  const matchMedia = vi.fn<(media: string) => typeof query>(() => query);
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- a stand-in with only what the page reads
  const win = {
    matchMedia,
    history: { length, back },
    location: { assign },
  } as unknown as PageWindow;
  const resize = (value: boolean) => {
    query.matches = value;
    for (const listener of listeners) listener();
  };
  return { win, back, assign, matchMedia, resize };
}

test("planning#324 the scene shows all of the map when wide and the crop around the pin when narrow", () => {
  expect(sceneViewBox(false)).toBe("0 0 1600 1000");
  expect(sceneViewBox(true)).toBe("960 250 460 520");
  expect(NARROW_QUERY).toBe("(max-width: 879px)");
});

test("planning#324 the scene is fitted at start and again when the screen crosses the narrow width", () => {
  const { scene } = page();
  const fake = fakeWindow(true, 1);
  startNotFoundPage(document, fake.win);
  expect(fake.matchMedia).toHaveBeenCalledWith(NARROW_QUERY);
  expect(scene.getAttribute("viewBox")).toBe("960 250 460 520");
  expect(scene.hasAttribute("data-fit")).toBe(true);
  fake.resize(false);
  expect(scene.getAttribute("viewBox")).toBe("0 0 1600 1000");
  fake.resize(true);
  expect(scene.getAttribute("viewBox")).toBe("960 250 460 520");
});

test("planning#324 Go back returns to the previous page when there is one", () => {
  const { back } = page();
  const fake = fakeWindow(false, 3);
  startNotFoundPage(document, fake.win);
  back.click();
  expect(fake.back).toHaveBeenCalledOnce();
  expect(fake.assign).not.toHaveBeenCalled();
});

test("planning#324 Go back goes home when the page is the first in its tab", () => {
  const { back } = page();
  const fake = fakeWindow(false, 1);
  startNotFoundPage(document, fake.win);
  back.click();
  expect(fake.assign).toHaveBeenCalledWith("/");
  expect(fake.back).not.toHaveBeenCalled();
});

test("planning#324 a page without its scene or Go back button fails visibly", () => {
  document.body.innerHTML = '<button id="back" type="button">Go back</button>';
  expect(() => startNotFoundPage(document, fakeWindow(false, 1).win)).toThrow(
    "The 404 page has no scene or Go back button",
  );
  document.body.innerHTML = '<svg id="scene"></svg>';
  expect(() => startNotFoundPage(document, fakeWindow(false, 1).win)).toThrow(
    "The 404 page has no scene or Go back button",
  );
});
