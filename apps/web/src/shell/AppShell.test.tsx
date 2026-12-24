import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../../test-support/lazy";
import { stubMatchMedia } from "../../test-support/match-media";
import { settleShell } from "../../test-support/shell";
import { locate } from "../icons/shapes/locate";
import { search } from "../icons/shapes/search";
import { AppShell } from "./AppShell";
import { SectionNav } from "./SectionNav";
import { useSheet } from "./use-sheet";

// Loads the offline chip's lazy chunk (ADR-0035), with a hook timeout sized for a cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(() => import("./OfflineChip"));
  await settleShell();
}, COLD_GRAPH_MS);
beforeEach(() => {
  vi.stubGlobal("innerHeight", 844);
  stubMatchMedia(() => false);
  // happy-dom has no layout: give the panel its half-height and implement pointer capture.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 0, 490),
  );
  Reflect.set(HTMLElement.prototype, "setPointerCapture", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "setPointerCapture");
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function must<T extends Element>(element: T | null): T {
  if (element === null) throw new Error("element missing");
  return element;
}
const app = (container: HTMLElement): HTMLElement =>
  must(container.querySelector<HTMLElement>(".app"));
const grip = (): HTMLElement => screen.getByRole("button", { name: /^Resize panel\./u });

function pointer(
  type: string,
  init: { clientY: number; pointerType?: string; button?: number; pointerId?: number },
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { pointerId: 1, pointerType: "touch", button: 0, ...init });
  act(() => {
    grip().dispatchEvent(event);
  });
}

test("METRO-105 the header holds the brand as the one Home link, by default and replaceable", () => {
  render(<AppShell>x</AppShell>);
  expect(screen.getAllByRole("link", { name: "Metro Station Finder, home" })).toHaveLength(1);
  expect(screen.getByRole("banner").contains(screen.getByRole("link", { name: /home$/u }))).toBe(
    true,
  );
  cleanup();
  render(<AppShell brand={<span>own logo</span>}>x</AppShell>);
  expect(screen.queryByRole("link", { name: /home$/u })).toBeNull();
  expect(screen.getByText("own logo")).toBeTruthy();
});

test("METRO-105 the sheet leaves room for the tab bar only when a section nav is drawn", () => {
  const { container } = render(<AppShell>x</AppShell>);
  expect(app(container).classList.contains("app--plain")).toBe(true);
  expect(must(container.querySelector("main")).className).toBe("panel panel--plain");
  cleanup();
  const withNav = render(
    <AppShell
      nav={<SectionNav items={[{ href: "/", label: "Nearby", icon: locate, current: true }]} />}
    >
      x
    </AppShell>,
  );
  expect(app(withNav.container).className).toBe("app");
  expect(must(withNav.container.querySelector("main")).className).toBe("panel");
});

test("METRO-105 landmarks: one banner, one main, a notifications region, in header-nav-main order", () => {
  const { container } = render(
    <AppShell
      label="Nearby"
      nav={<SectionNav items={[{ href: "/", label: "Nearby", icon: locate, current: true }]} />}
    >
      <p>content</p>
    </AppShell>,
  );
  expect(screen.getAllByRole("banner")).toHaveLength(1);
  expect(screen.getAllByRole("main")).toHaveLength(1);
  expect(screen.getByRole("main", { name: "Nearby" })).toBeTruthy();
  expect(screen.getByRole("region", { name: "Notifications" })).toBeTruthy();
  const order = [...container.querySelectorAll("header, nav, main")].map((node) => node.tagName);
  expect(order).toEqual(["HEADER", "NAV", "MAIN"]);
  expect(screen.getByText("content")).toBeTruthy();
});

test("METRO-105 the header holds the brand and action slots and the theme button; the map slot is optional", () => {
  const { container } = render(
    <AppShell
      brand={<span>logo</span>}
      actions={<button type="button">find</button>}
      map={<i>map</i>}
    >
      x
    </AppShell>,
  );
  const header = screen.getByRole("banner");
  expect(header.textContent).toContain("logo");
  expect(screen.getByRole("button", { name: "find" })).toBeTruthy();
  expect(screen.getByRole("button", { name: /^Theme: /u })).toBeTruthy();
  expect(container.querySelector(".app__map-frame")?.textContent).toBe("map");
  cleanup();
  const bare = render(<AppShell>x</AppShell>);
  expect(bare.container.querySelector(".app__map-frame")).toBeNull();
  expect(bare.container.querySelector("nav")).toBeNull();
  expect(bare.container.querySelector("main")?.className).toBe("panel panel--plain");
});

test("METRO-105 the section nav is links with aria-current, never tabs", () => {
  render(
    <AppShell
      nav={
        <SectionNav
          items={[
            { href: "/", label: "Nearby", icon: locate, current: true },
            { href: "/line", label: "Line", icon: search },
          ]}
        />
      }
    >
      x
    </AppShell>,
  );
  const nav = screen.getByRole("navigation", { name: "Sections" });
  expect(nav.querySelectorAll("a")).toHaveLength(2);
  expect(screen.getByRole("link", { name: "Nearby" }).getAttribute("aria-current")).toBe("page");
  expect(screen.getByRole("link", { name: "Line" }).hasAttribute("aria-current")).toBe(false);
  expect(screen.queryAllByRole("tab")).toHaveLength(0);
  expect(document.querySelector('[role="tablist"]')).toBeNull();
});

test("METRO-105 the scroll area is not a Tab stop of its own (Firefox would add one)", () => {
  const { container } = render(<AppShell>x</AppShell>);
  expect(container.querySelector(".panel__scroll")?.getAttribute("tabindex")).toBe("-1");
});

test("METRO-105 the sheet starts at half and the handle row has the three controls in order", () => {
  const { container } = render(<AppShell>x</AppShell>);
  expect(app(container).getAttribute("data-snap")).toBe("half");
  const names = [...container.querySelectorAll(".panel__handle button")].map(
    (b) => b.textContent || b.getAttribute("aria-label"),
  );
  expect(names).toEqual([
    "Make panel smaller",
    "Resize panel. Now half height. Drag, or use the arrow keys.",
    "Make panel larger",
  ]);
});

test("METRO-105 a tap on the grip cycles half, full, peek, half", () => {
  const { container } = render(<AppShell>x</AppShell>);
  for (const expected of ["full", "peek", "half"]) {
    fireEvent.click(grip());
    expect(app(container).getAttribute("data-snap")).toBe(expected);
  }
});

test("METRO-105 the arrow keys and the two text buttons change the snap", () => {
  const { container } = render(<AppShell initialSnap="peek">x</AppShell>);
  fireEvent.keyDown(grip(), { key: "ArrowUp" });
  expect(app(container).getAttribute("data-snap")).toBe("half");
  fireEvent.keyDown(grip(), { key: "ArrowUp" });
  expect(app(container).getAttribute("data-snap")).toBe("full");
  fireEvent.keyDown(grip(), { key: "ArrowDown" });
  expect(app(container).getAttribute("data-snap")).toBe("half");
  const other = fireEvent.keyDown(grip(), { key: "a" });
  expect(other).toBe(true);
  expect(app(container).getAttribute("data-snap")).toBe("half");
  fireEvent.click(screen.getByRole("button", { name: "Make panel larger" }));
  expect(app(container).getAttribute("data-snap")).toBe("full");
  fireEvent.click(screen.getByRole("button", { name: "Make panel smaller" }));
  fireEvent.click(screen.getByRole("button", { name: "Make panel smaller" }));
  expect(app(container).getAttribute("data-snap")).toBe("peek");
});

test("METRO-105 dragging writes --sheet-h through the CSSOM, marks the panel and snaps on release", () => {
  const { container } = render(<AppShell>x</AppShell>);
  const panel = must(container.querySelector("main"));
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 498 }); // under the 4px threshold: still a tap
  expect(panel.hasAttribute("data-dragging")).toBe(false);
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
  pointer("pointermove", { clientY: 400 }); // 100px up from 490 = 590
  expect(panel.hasAttribute("data-dragging")).toBe(true);
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("590px");
  pointer("pointermove", { clientY: -900 }); // clamped to full: 844 - 64 - 8 with no nav drawn
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("772px");
  pointer("pointerup", { clientY: -900 });
  expect(app(container).getAttribute("data-snap")).toBe("full");
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
  expect(panel.hasAttribute("data-dragging")).toBe(false);
  expect(container.querySelector("[style]")).toBeNull(); // not even an empty attribute is left behind
  // The click that ends a drag must not also cycle the snap.
  fireEvent.click(grip());
  expect(app(container).getAttribute("data-snap")).toBe("full");
});

test("METRO-126 a press and release under the drag threshold changes no snap and its click still cycles", () => {
  const { container } = render(<AppShell>x</AppShell>);
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 498 });
  pointer("pointerup", { clientY: 498 });
  expect(app(container).getAttribute("data-snap")).toBe("half");
  fireEvent.click(grip());
  expect(app(container).getAttribute("data-snap")).toBe("full");
});

test("METRO-126 ending a drag removes only the sheet height and keeps another inline style on the shell", () => {
  const { container } = render(<AppShell>x</AppShell>);
  app(container).style.setProperty("--probe", "1");
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 400 });
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("590px");
  pointer("pointercancel", { clientY: 400 });
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
  expect(app(container).style.getPropertyValue("--probe")).toBe("1");
  expect(app(container).hasAttribute("style")).toBe(true);
});

test("METRO-105 a drag down to the bottom snaps to peek and a tap after a drag works again", () => {
  const { container } = render(<AppShell>x</AppShell>);
  pointer("pointerdown", { clientY: 100 });
  // 490 - 800 clamps to peek: revision 10 never lets a drag go below peek (was 120px).
  pointer("pointermove", { clientY: 900 });
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("262px");
  pointer("pointerup", { clientY: 900 });
  expect(app(container).getAttribute("data-snap")).toBe("peek");
  fireEvent.click(grip());
  fireEvent.click(grip());
  expect(app(container).getAttribute("data-snap")).toBe("half");
});

test("METRO-105 a cancelled drag restores the sheet and changes no snap; a right mouse button starts none", () => {
  const { container } = render(<AppShell>x</AppShell>);
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 300 });
  pointer("pointercancel", { clientY: 300 });
  expect(app(container).getAttribute("data-snap")).toBe("half");
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
  expect(container.querySelector("main")?.hasAttribute("data-dragging")).toBe(false);
  pointer("pointerdown", { clientY: 500, pointerType: "mouse", button: 2 });
  pointer("pointermove", { clientY: 300 });
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
  pointer("pointerup", { clientY: 300 });
  expect(app(container).getAttribute("data-snap")).toBe("half");
  // Move or release with no drag in progress is ignored.
  pointer("pointermove", { clientY: 100 });
  pointer("pointerup", { clientY: 100 });
  expect(app(container).getAttribute("data-snap")).toBe("half");
});

function Typing() {
  const { snap, setSnap } = useSheet();
  return (
    <button type="button" onClick={() => setSnap("full")}>
      now {snap}
    </button>
  );
}

test("METRO-105 a slice can set the snap through useSheet and outside the shell it throws", () => {
  const { container } = render(
    <AppShell>
      <Typing />
    </AppShell>,
  );
  fireEvent.click(screen.getByRole("button", { name: "now half" }));
  expect(app(container).getAttribute("data-snap")).toBe("full");
  cleanup();
  expect(() => render(<Typing />)).toThrow("useSheet needs AppShell");
});

/** The shell with one button in its content; scrollIntoView calls are recorded. */
function sheetWithButton() {
  const seen: Element[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function record(
    this: HTMLElement,
  ) {
    seen.push(this);
  });
  render(
    <AppShell>
      <button type="button">inside</button>
    </AppShell>,
  );
  const panel = screen.getByRole("main");
  const content = must(document.querySelector<HTMLElement>(".panel__scroll"));
  const button = screen.getByRole("button", { name: "inside" });
  return { panel, content, button, seen };
}

/** The end of a transition of the target, as the browser fires it. */
function transitionEnd(target: Element): void {
  act(() => {
    target.dispatchEvent(new Event("transitionend", { bubbles: true }));
  });
}

/** The rider scrolls the content so the element sits above the scroller's box (0 to 490). */
function scrolledAway(content: HTMLElement, element: HTMLElement): void {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
    this: HTMLElement,
  ) {
    return this === element ? new DOMRect(0, -300, 0, 40) : new DOMRect(0, 0, 0, 490);
  });
  fireEvent.scroll(content);
}

test("planning#301 when the sheet's height change ends, focused content in view is scrolled into its visible part", () => {
  const { panel, button, seen } = sheetWithButton();
  act(() => button.focus());
  transitionEnd(panel);
  expect(seen).toEqual([button]);
});

test("planning#301 a child's transition, focus on the scroller or outside the content scroll nothing", () => {
  const { panel, content, button, seen } = sheetWithButton();
  act(() => button.focus());
  transitionEnd(button);
  act(() => content.focus());
  transitionEnd(panel);
  act(() => button.focus());
  act(() => grip().focus());
  transitionEnd(panel);
  expect(seen).toEqual([]);
});

test("planning#301 a rider who scrolled away from the focused element keeps their place when the sheet resizes", () => {
  const { panel, content, button, seen } = sheetWithButton();
  act(() => button.focus());
  scrolledAway(content, button);
  transitionEnd(panel);
  expect(seen).toEqual([]);
});

test("planning#301 a scroll while the sheet's height is changing is the resize's, not the rider's", () => {
  const { panel, content, button, seen } = sheetWithButton();
  act(() => button.focus());
  vi.spyOn(panel, "getAnimations").mockReturnValue([new Animation()]);
  scrolledAway(content, button);
  transitionEnd(panel);
  expect(seen).toEqual([button]);
});
/**
 * A sheet with a search field and, when `result` is set, a result marked as the key content (`data-sheet-key`).
 * scrollIntoView and the scroller's scrollTo calls are recorded.
 */
function sheetWithResult(result: boolean) {
  const calls: string[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function record(
    this: HTMLElement,
    options?: boolean | ScrollIntoViewOptions,
  ) {
    const block = typeof options === "object" ? options.block : undefined;
    calls.push(`${this.id} ${String(block)}`);
  });
  vi.spyOn(HTMLElement.prototype, "scrollTo").mockImplementation(function record(
    this: HTMLElement,
  ) {
    calls.push(`${this.id} top`);
  });
  render(
    <AppShell>
      <input id="field" aria-label="field" />
      {result && (
        <article id="result" data-sheet-key>
          <h2 id="heading" tabIndex={-1}>
            result
          </h2>
        </article>
      )}
    </AppShell>,
  );
  return { panel: screen.getByRole("main"), calls };
}

/** The grip's ArrowDown, twice: from half (or full) to peek. */
function lower(): void {
  act(() => grip().focus());
  fireEvent.keyDown(grip(), { key: "ArrowDown" });
  fireEvent.keyDown(grip(), { key: "ArrowDown" });
}

/** A drag on the grip: dispatched pointer events move no focus, as a touch in WebKit does not. */
function drag(from: number, to: number): void {
  pointer("pointerdown", { clientY: from });
  pointer("pointermove", { clientY: to });
  pointer("pointerup", { clientY: to });
}

test("planning#352 a drop to peek shows the result at the sheet's top edge, and again when the height settles", () => {
  const { panel, calls } = sheetWithResult(true);
  lower();
  expect(document.querySelector(".app")?.getAttribute("data-snap")).toBe("peek");
  expect(calls).toEqual(["result start"]);
  transitionEnd(panel);
  expect(calls).toEqual(["result start", "result start"]);
});

test("planning#352 before a result a drop to peek scrolls the content back to its top (heading and field)", () => {
  const { panel, calls } = sheetWithResult(false);
  lower();
  transitionEnd(panel);
  expect(calls).toEqual(["content top", "content top"]);
});

test("planning#352 focus on the result heading keeps the result aligned at peek; focus elsewhere in view wins", () => {
  const { calls } = sheetWithResult(true);
  act(() => screen.getByRole("heading", { name: "result" }).focus());
  drag(300, 600);
  expect(document.querySelector(".app")?.getAttribute("data-snap")).toBe("peek");
  expect(calls).toEqual(["result start"]);
  drag(600, 300);
  act(() => screen.getByRole("textbox", { name: "field" }).focus());
  drag(300, 600);
  expect(calls).toEqual(["result start", "field nearest"]);
});

test("planning#352 a sidebar (no handle drawn) keeps its scroll when a slice sets peek", () => {
  const { panel, calls } = sheetWithResult(true);
  // shell.css hides the handle at 768 px and up; happy-dom has no stylesheet, so the test hides it inline.
  must(document.querySelector<HTMLElement>(".panel__handle")).style.display = "none";
  // The hidden grip is out of the accessibility tree; its key handler stands in for a slice's setSnap("peek").
  const hiddenGrip = must(document.querySelector(".panel__grip"));
  fireEvent.keyDown(hiddenGrip, { key: "ArrowDown" });
  expect(document.querySelector(".app")?.getAttribute("data-snap")).toBe("peek");
  transitionEnd(panel);
  expect(calls).toEqual([]);
});

test("planning#352 at half or full the content keeps its scroll: only the focused element is followed", () => {
  const { panel, calls } = sheetWithResult(true);
  transitionEnd(panel);
  fireEvent.keyDown(grip(), { key: "ArrowUp" });
  transitionEnd(panel);
  expect(calls).toEqual([]);
});

test("METRO-105 the toast region is present and empty, and no element has a style attribute at rest", () => {
  const { container } = render(<AppShell>x</AppShell>);
  expect(screen.getByRole("region", { name: "Notifications" }).textContent).toBe("");
  expect(container.querySelectorAll("[style]")).toHaveLength(0);
});

test("planning#372 focus on the sheet's own scroller, as Safari gives it on a button press, keeps the peek", () => {
  const { container } = render(<AppShell initialSnap="peek">x</AppShell>);
  const scroller = container.querySelector<HTMLElement>(".panel__scroll");
  act(() => scroller?.focus());
  expect(document.activeElement).toBe(scroller);
  expect(app(container).getAttribute("data-snap")).toBe("peek");
});

test("planning#372 Skip to content raises a peeking sheet to half", () => {
  const { container } = render(<AppShell initialSnap="peek">x</AppShell>);
  const skip = screen.getByRole("link", { name: "Skip to content" });
  act(() => skip.focus());
  expect(app(container).getAttribute("data-snap")).toBe("peek");
  fireEvent.click(skip);
  expect(app(container).getAttribute("data-snap")).toBe("half");
});

test("METRO-105 keyboard focus entering the content of a peeking sheet opens it to half", () => {
  const { container } = render(
    <AppShell initialSnap="peek">
      <button type="button">first control</button>
    </AppShell>,
  );
  expect(app(container).getAttribute("data-snap")).toBe("peek");
  // The handle's own controls do not open it, so a keyboard user can still resize from the grip.
  act(() => grip().focus());
  act(() => screen.getByRole("button", { name: "Make panel larger" }).focus());
  expect(app(container).getAttribute("data-snap")).toBe("peek");
  act(() => screen.getByRole("button", { name: "first control" }).focus());
  expect(app(container).getAttribute("data-snap")).toBe("half");
});

test("METRO-105 focus in the content leaves a half or full sheet where it is", () => {
  for (const initial of ["half", "full"] as const) {
    const { container } = render(
      <AppShell initialSnap={initial}>
        <button type="button">control</button>
      </AppShell>,
    );
    act(() => screen.getByRole("button", { name: "control" }).focus());
    expect(app(container).getAttribute("data-snap")).toBe(initial);
    cleanup();
  }
});

test("METRO-105 each snap change is announced politely as panel text", () => {
  render(<AppShell>x</AppShell>);
  const status = must(document.querySelector(".panel__handle output"));
  expect(status.textContent).toBe("Panel half height");
  expect(status.className).toBe("visually-hidden");
  fireEvent.click(grip());
  expect(status.textContent).toBe("Panel full height");
});

test("METRO-105 a lost pointer capture restores the sheet and changes no snap", () => {
  const { container } = render(<AppShell>x</AppShell>);
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 300 });
  expect(app(container).style.getPropertyValue("--sheet-h")).not.toBe("");
  pointer("lostpointercapture", { clientY: 300 });
  expect(app(container).getAttribute("data-snap")).toBe("half");
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
  expect(container.querySelector("[style]")).toBeNull();
  expect(must(container.querySelector("main")).hasAttribute("data-dragging")).toBe(false);
});

test("METRO-105 unmounting during a drag leaves no dragging marker or sheet height behind", () => {
  const { container, unmount } = render(<AppShell>x</AppShell>);
  const shell = app(container);
  const panel = must(container.querySelector("main"));
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 300 });
  expect(panel.hasAttribute("data-dragging")).toBe(true);
  unmount();
  expect(panel.hasAttribute("data-dragging")).toBe(false);
  expect(shell.style.getPropertyValue("--sheet-h")).toBe("");
  expect(shell.hasAttribute("style")).toBe(false);
});

test("METRO-105 a second pointer during a drag is ignored and the first still finishes it", () => {
  const { container } = render(<AppShell>x</AppShell>);
  pointer("pointerdown", { clientY: 500, pointerId: 1 });
  pointer("pointermove", { clientY: 400, pointerId: 1 });
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("590px");
  pointer("pointerdown", { clientY: 100, pointerId: 2 }); // must not restart the drag
  pointer("pointermove", { clientY: -900, pointerId: 2 }); // must not move the sheet
  pointer("pointerup", { clientY: -900, pointerId: 2 }); // must not end the drag
  pointer("pointercancel", { clientY: 0, pointerId: 2 }); // nor cancel it
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("590px");
  expect(app(container).getAttribute("data-snap")).toBe("half");
  pointer("pointermove", { clientY: 300, pointerId: 1 }); // 490 + 200 = 690, nearest to full
  pointer("pointerup", { clientY: 300, pointerId: 1 });
  expect(app(container).getAttribute("data-snap")).toBe("full");
  expect(app(container).style.getPropertyValue("--sheet-h")).toBe("");
});

test("METRO-105 a key press after a drag that ended off the grip is not swallowed", () => {
  const { container } = render(<AppShell>x</AppShell>);
  pointer("pointerdown", { clientY: 500 });
  pointer("pointermove", { clientY: 300 });
  pointer("lostpointercapture", { clientY: 300 }); // the pointer left; no click follows
  fireEvent.keyDown(grip(), { key: "Enter" });
  fireEvent.click(grip()); // the click a keyboard Enter or Space produces
  expect(app(container).getAttribute("data-snap")).toBe("full");
});

test("METRO-111 the map slot comes after the panel in the DOM, so the header and panel are reached first", () => {
  const { container } = render(
    <AppShell map={<button type="button">map control</button>}>
      <button type="button">panel control</button>
    </AppShell>,
  );
  const order = [...container.querySelectorAll("header, main, .app__map, .toast-region")].map(
    (node) => node.tagName.toLowerCase() + (node.className === "" ? "" : `.${node.className}`),
  );
  expect(order).toEqual([
    "header.app-header",
    "main.panel panel--plain",
    "div.app__map",
    "section.toast-region",
  ]);
  const buttons = [...container.querySelectorAll("button")].map((button) => button.textContent);
  expect(buttons.indexOf("panel control")).toBeLessThan(buttons.indexOf("map control"));
});

test("METRO-115 when the sheet reaches full while focus is in the map, focus moves to the sheet grip", () => {
  render(
    <AppShell initialSnap="half" map={<button type="button">inside the map</button>}>
      x
    </AppShell>,
  );
  screen.getByRole("button", { name: "inside the map" }).focus();
  fireEvent.click(screen.getByRole("button", { name: "Make panel larger" }));
  expect(document.activeElement).toBe(grip());
});

test("METRO-115 a full sheet leaves focus alone when it is not in the map", () => {
  render(
    <AppShell initialSnap="half" map={<button type="button">inside the map</button>}>
      <button type="button">in the panel</button>
    </AppShell>,
  );
  const inPanel = screen.getByRole("button", { name: "in the panel" });
  inPanel.focus();
  fireEvent.click(screen.getByRole("button", { name: "Make panel larger" }));
  expect(document.activeElement).toBe(inPanel);
});

// Revision 10, interactions.md "Chrome": "Controls cluster: palette trigger, then theme. It is a `role="group"`
// labelled "App controls"." The palette trigger is absent until the palette ticket (CTO ruling on planning#160).
test("planning#160 the header is the brand, then the App controls group holding the theme button; no palette trigger", () => {
  render(<AppShell actions={<button type="button">extra</button>}>x</AppShell>);
  const header = screen.getByRole("banner");
  const group = screen.getByRole("group", { name: "App controls" });
  expect(header.contains(group)).toBe(true);
  expect(group.classList.contains("ctl-cluster")).toBe(true);
  // The action slot comes first inside the cluster, the theme button last.
  expect([...group.querySelectorAll("button")].map((button) => button.textContent)).toEqual([
    "extra",
    "",
  ]);
  expect(group.lastElementChild).toBe(screen.getByRole("button", { name: /^Theme: /u }));
  // The brand link comes before the cluster in the DOM, so in focus order too.
  const home = screen.getByRole("link", { name: "Metro Station Finder, home" });
  expect(home.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  cleanup();
  render(<AppShell>x</AppShell>);
  expect(screen.queryByRole("button", { name: /search/iu })).toBeNull();
  expect(
    screen.getByRole("group", { name: "App controls" }).querySelectorAll("button"),
  ).toHaveLength(1);
});

/** Sets what `navigator.onLine` reports and fires the matching window event, as a browser does. */
function connection(online: boolean): void {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(online);
  act(() => {
    window.dispatchEvent(new Event(online ? "online" : "offline"));
  });
}

/**
 * Waits for the chip's lazy boundary to resolve. The chunk is already loaded (`beforeAll`), so this is only the
 * lazy hand-off; `vi.dynamicImportSettled` resolves when every started import has settled and one timer tick later.
 */
const chipLoaded = (): Promise<void> =>
  act(async () => {
    await vi.dynamicImportSettled();
  });

// Revision 10, handoff.md "Offline chip (rev 3)": "`.offline-chip` reads "Offline" with the `wifi-off` icon. It
// shows whenever `navigator.onLine` is false and disappears on the `online` event. Phone: in the header row,
// directly after the brand chip. [...] It is a status, not a control, and is announced once through the polite
// live region together with the offline notice."
test("planning#160 the offline chip shows while the browser reports no connection, after the brand, and is not a control or a live region", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  render(<AppShell>x</AppShell>);
  await chipLoaded();
  const chip = screen.getByText("Offline");
  expect(chip.classList.contains("offline-chip")).toBe(true);
  expect(chip.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  expect(screen.getByRole("banner").contains(chip)).toBe(true);
  // Directly after the brand.
  expect(screen.getByRole("link", { name: /home$/u }).nextElementSibling).toBe(chip);
  // Not focusable, and not announced by itself: the offline notice's polite region is the one announcement.
  expect(chip.hasAttribute("tabindex")).toBe(false);
  expect(chip.closest("output, [role], [aria-live]")).toBeNull();
  connection(true);
  expect(screen.queryByText("Offline")).toBeNull();
  connection(false);
  expect(screen.getByText("Offline")).toBeTruthy();
});

test("planning#160 online, no offline chip is drawn", async () => {
  // A fresh shell whose chip import is counted, so the case cannot pass while the lazy boundary is still pending.
  vi.resetModules();
  const chunk = vi.fn<(importOriginal: () => Promise<unknown>) => Promise<unknown>>(
    async (importOriginal) => importOriginal(),
  );
  vi.doMock("./OfflineChip", chunk);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  try {
    const { AppShell: Fresh } = await import("./AppShell");
    render(<Fresh>x</Fresh>);
    await chipLoaded();
    expect(chunk).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Offline")).toBeNull();
  } finally {
    vi.doUnmock("./OfflineChip");
  }
});

// planning#160 review: a status chip fails quietly. A chip chunk that cannot load draws nothing: no failure region
// and no extra Tab stop in the header.
test("planning#160 a chip chunk that cannot load leaves the header with no extra focusable element", async () => {
  vi.resetModules();
  const chunk = vi.fn<() => never>(() => {
    throw new TypeError("chunk failed");
  });
  vi.doMock("./OfflineChip", chunk);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  try {
    const { AppShell: Fresh } = await import("./AppShell");
    render(<Fresh>x</Fresh>);
    await chipLoaded();
    // The import was attempted and has failed, so the empty header below is the settled state, not a pending one.
    expect(chunk).toHaveBeenCalledTimes(1);
    const header = screen.getByRole("banner");
    const focusable = [
      ...header.querySelectorAll("a[href], button, input, select, textarea, [tabindex]"),
    ];
    expect(focusable).toEqual([
      screen.getByRole("link", { name: "Metro Station Finder, home" }),
      screen.getByRole("button", { name: /^Theme: /u }),
    ]);
    expect(header.querySelector("section, output, [role]")).toBeNull();
    expect(screen.queryByText("Offline")).toBeNull();
  } finally {
    vi.doUnmock("./OfflineChip");
  }
});

test("planning#348 m10 the skip link comes first and moves focus into the content, leaving the URL alone", () => {
  const { container } = render(<AppShell>x</AppShell>);
  const skip = screen.getByRole("link", { name: "Skip to content" });
  const [first] = container.querySelectorAll("a[href], button");
  expect(first).toBe(skip);
  const before = location.href;
  fireEvent.click(skip);
  expect(document.activeElement).toBe(document.getElementById("content"));
  expect(document.getElementById("content")?.closest("main")).not.toBeNull();
  expect(location.href).toBe(before);
});

test("planning#356 a control focused in the band the scroller keeps clear at its top is scrolled into view", async () => {
  render(
    <AppShell>
      <button type="button">in the band</button>
    </AppShell>,
  );
  const scroller = document.querySelector<HTMLElement>(".panel__scroll");
  if (scroller === null) throw new Error("no scroller");
  scroller.style.setProperty("scroll-padding-top", "124px");
  const button = screen.getByRole("button", { name: "in the band" });
  const into = vi.fn<(options?: ScrollIntoViewOptions) => void>();
  button.scrollIntoView = into;
  // Keyboard focus (planning#355: only it is moved).
  const own = button.matches.bind(button);
  Object.defineProperty(button, "matches", {
    value: (query: string) => query === ":focus-visible" || own(query),
  });
  let top = 40;
  // The shell's setup mocks the prototype's rect; this one answers for the scroller and the control by element.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
    this: HTMLElement,
  ) {
    return this === button ? new DOMRect(0, top, 100, 44) : new DOMRect(0, 0, 400, 800);
  });
  // The control's top is 40 px into the scroller, inside its 124 px band (WebKit leaves it there).
  fireEvent.focus(button);
  // planning#355: the check runs in the next frame.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toEqual([[{ block: "nearest" }]]);
  // Below the band nothing moves.
  top = 300;
  fireEvent.focus(button);
  // planning#355: the check runs in the next frame.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toHaveLength(1);
});

test("planning#355 :focus-visible is read a frame after the focus event, when WebKit first matches it", async () => {
  render(
    <AppShell>
      <button type="button">in the band</button>
    </AppShell>,
  );
  const scroller = document.querySelector<HTMLElement>(".panel__scroll");
  if (scroller === null) throw new Error("no scroller");
  scroller.style.setProperty("scroll-padding-top", "124px");
  const button = screen.getByRole("button", { name: "in the band" });
  const into = vi.fn<(options?: ScrollIntoViewOptions) => void>();
  button.scrollIntoView = into;
  // As in WebKit: the control does not match :focus-visible while its focus event runs, only once it has returned.
  let keyboard = false;
  const own = button.matches.bind(button);
  Object.defineProperty(button, "matches", {
    value: (query: string) => (query === ":focus-visible" ? keyboard : own(query)),
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
    this: HTMLElement,
  ) {
    return this === button ? new DOMRect(0, 40, 100, 44) : new DOMRect(0, 0, 400, 800);
  });
  fireEvent.focus(button);
  keyboard = true;
  expect(into).not.toHaveBeenCalled();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toEqual([[{ block: "nearest" }]]);
});

test("planning#369 keyboard focus below the scroller's view is scrolled into view; a tap there is not", async () => {
  render(
    <AppShell>
      <button type="button">below the view</button>
    </AppShell>,
  );
  const button = screen.getByRole("button", { name: "below the view" });
  const into = vi.fn<(options?: ScrollIntoViewOptions) => void>();
  button.scrollIntoView = into;
  let keyboard = false;
  const own = button.matches.bind(button);
  Object.defineProperty(button, "matches", {
    value: (query: string) => (query === ":focus-visible" ? keyboard : own(query)),
  });
  let top = 780;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
    this: HTMLElement,
  ) {
    return this === button ? new DOMRect(0, top, 100, 44) : new DOMRect(0, 0, 400, 800);
  });
  // The control's bottom (824 px) is past the scroller's bottom edge (800 px), as WebKit leaves a focused summary.
  fireEvent.focus(button);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into).not.toHaveBeenCalled();
  keyboard = true;
  fireEvent.focus(button);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toEqual([[{ block: "nearest" }]]);
  // Wholly inside the view nothing moves.
  top = 600;
  fireEvent.focus(button);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toHaveLength(1);
  // The band the scroller keeps clear at its bottom (shell.css, 96 px): inside the view but in the band, it moves.
  const scroller = document.querySelector<HTMLElement>(".panel__scroll");
  if (scroller === null) throw new Error("no scroller");
  scroller.style.setProperty("scroll-padding-bottom", "96px");
  // Bottom 724 px: past 704 px, the band's top edge.
  top = 680;
  fireEvent.focus(button);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toHaveLength(2);
  // Bottom 704 px: on the band's edge, so wholly clear of it, and nothing moves.
  top = 660;
  fireEvent.focus(button);
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toHaveLength(2);
});

test("planning#355 pointer focus in the band is never scrolled; keyboard focus there still is", async () => {
  render(
    <AppShell>
      <button type="button">in the band</button>
    </AppShell>,
  );
  const scroller = document.querySelector<HTMLElement>(".panel__scroll");
  if (scroller === null) throw new Error("no scroller");
  scroller.style.setProperty("scroll-padding-top", "124px");
  const button = screen.getByRole("button", { name: "in the band" });
  const into = vi.fn<(options?: ScrollIntoViewOptions) => void>();
  button.scrollIntoView = into;
  let keyboard = false;
  const own = button.matches.bind(button);
  Object.defineProperty(button, "matches", {
    value: (query: string) => (query === ":focus-visible" ? keyboard : own(query)),
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function rect(
    this: HTMLElement,
  ) {
    return this === button ? new DOMRect(0, 40, 100, 44) : new DOMRect(0, 0, 400, 800);
  });
  // A tap or click: no :focus-visible, so the control stays where the pointer pressed it.
  fireEvent.focus(button);
  // planning#355: the check runs in the next frame.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into).not.toHaveBeenCalled();
  keyboard = true;
  fireEvent.focus(button);
  // planning#355: the check runs in the next frame.
  await new Promise((resolve) => requestAnimationFrame(resolve));
  expect(into.mock.calls).toEqual([[{ block: "nearest" }]]);
});
