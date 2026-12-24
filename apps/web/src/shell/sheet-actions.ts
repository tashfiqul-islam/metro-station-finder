import type { FocusEvent, KeyboardEvent, PointerEvent, TransitionEvent, UIEvent } from "react";

import type { SheetActions, SheetScope } from "./AppShell";
import { sheetActions } from "./AppShell";
import { mounted } from "./mounted";
import {
  DRAG_THRESHOLD_PX,
  PEEK_PX,
  RESERVE_PLAIN_PX,
  RESERVE_WITH_NAV_PX,
  SHEET_KEY_SELECTOR,
  clampHeight,
  cycleSnap,
  keySnap,
  largerSnap,
  nearestSnap,
  smallerSnap,
} from "./sheet";

/**
 * What the sheet does (ADR-0035 amendment, 2026-12-24, planning#366): the drag, the snap buttons and keys, and the
 * alignment of the content to the sheet's height. `AppShell` draws the sheet and calls these through `sheetActions`;
 * this module fills that object when the route table chunk is evaluated (`lazy-hooks.ts`), so it stays out of the
 * first-visit entry. Hydration and every fresh render of a built page wait for the route table (ADR-0037), so no
 * press waits on a fetch; a page whose route table cannot load shows the reload region and a sheet that does not move.
 */

/**
 * planning#301: the element that took focus in the sheet's content, while the rider has it in view. Module scope.
 * shortcut: one shell per page; an element scrolled out of view is not followed again until it takes focus again.
 */
let seen: Element | null = null;

/**
 * Aligns the sheet's content to its height (`panel` is the `main`). planning#352: a peeking sheet shows its key
 * content, the slice's current result (`data-sheet-key`) at its top edge, or the top of the content before one, so
 * no control is left cut in half under the handle. Focus the rider has in view outside the result wins, and at half
 * and full only that focus is kept in view (planning#301).
 */
function align(panel: HTMLElement): void {
  const focused = seen === document.activeElement ? seen : null;
  // A sidebar (768 px and up) draws no handle and has no peek, though the snap is kept for a narrower window.
  const sheet = panel.querySelector(".panel__handle");
  const drawn = sheet !== null && getComputedStyle(sheet).display !== "none";
  if (drawn && panel.parentElement?.getAttribute("data-snap") === "peek") {
    const scroller = panel.querySelector(".panel__scroll");
    const key = scroller?.querySelector(SHEET_KEY_SELECTOR);
    if (key && (focused === null || key.contains(focused))) {
      key.scrollIntoView({ block: "start" });
      return;
    }
    if (!key) scroller?.scrollTo({ top: 0 });
  }
  focused?.scrollIntoView({ block: "nearest" });
}

/**
 * Keeps keyboard focus wholly in the scroller's view (WCAG 2.4.11). WebKit's focus scroll ignores `scroll-padding`
 * (planning#356), so a control that takes focus in the band the scroller keeps clear at its top, under the brand and
 * the tabs (nav.css), stays covered; and it may not scroll a focused `<summary>` into view at all, which leaves a Terms
 * Details control below the panel's view, under the map (planning#369). Scrolling it into view by script honours the
 * padding at both edges; elsewhere the browser has already done so and nothing moves. Only keyboard focus
 * (`:focus-visible`) is moved: a tap or click never scrolls, so a press on a half-faded control is never moved away.
 * Read in the next frame: WebKit does not match `:focus-visible` yet while the focus event runs (planning#355).
 */
function keepInView(scroller: HTMLElement, focused: Element): void {
  requestAnimationFrame(() => {
    if (!focused.matches(":focus-visible")) return;
    const style = getComputedStyle(scroller);
    const view = scroller.getBoundingClientRect();
    const box = focused.getBoundingClientRect();
    // `auto` (no padding set) reads as 0.
    const top = view.top + (Number.parseFloat(style.scrollPaddingTop) || 0);
    const bottom = view.bottom - (Number.parseFloat(style.scrollPaddingBottom) || 0);
    if (box.top < top || box.bottom > bottom) focused.scrollIntoView({ block: "nearest" });
  });
}

/** The resting height the page's CSS gives (shell.css writes it as the panel's minimum height, planning#372). */
const peekOf = (panel: HTMLElement): number =>
  Number.parseFloat(getComputedStyle(panel).minHeight) || PEEK_PX;

/** The map layout's full height, its panel's maximum in shell.css (planning#375); undefined where the CSS sets none. */
const fullOf = (panel: HTMLElement): number | undefined =>
  Number.parseFloat(getComputedStyle(panel).maxHeight) || undefined;

/** The bottom safe area: what the sheet's `bottom` in shell.css adds to the reserve (planning#374). */
const safeBottomOf = (panel: HTMLElement, hasNav: boolean): number => {
  const reserve = hasNav ? RESERVE_WITH_NAV_PX : RESERVE_PLAIN_PX;
  // `auto` (no stylesheet) reads as no safe area.
  return (Number.parseFloat(getComputedStyle(panel).bottom) || reserve) - reserve;
};

/** Undoes a drag in the DOM: no `--sheet-h`, no empty style attribute, no `data-dragging`. */
function clearDrag(shell: HTMLElement, panel: HTMLElement): void {
  shell.style.removeProperty("--sheet-h");
  // removeProperty leaves an empty style attribute behind; drop it so the page has none at rest.
  if (shell.style.length === 0) shell.removeAttribute("style");
  panel.removeAttribute("data-dragging");
}

/**
 * Ends the drag of the event's pointer (events of any other pointer are ignored). Only a release (`pointerup`) sets
 * the nearest snap; a cancelled or lost pointer restores the sheet.
 */
function finish(event: PointerEvent<HTMLElement>, scope: SheetScope): void {
  const current = scope.drag.current;
  if (current?.pointerId !== event.pointerId) return;
  const commit = event.type === "pointerup";
  scope.drag.current = null;
  clearDrag(mounted(scope.app), mounted(scope.panel));
  if (current.moved) {
    scope.dragged.current = true;
    // planning#355: in the map layout half sits under the floating card (`--sheet-half`).
    if (commit)
      scope.setSnap(
        nearestSnap(
          current.height,
          window.innerHeight,
          scope.hasNav,
          document.querySelector(".top-card")?.getBoundingClientRect().bottom,
          peekOf(mounted(scope.panel)),
          safeBottomOf(mounted(scope.panel), scope.hasNav),
          fullOf(mounted(scope.panel)),
        ),
      );
  }
}

const actions: SheetActions = {
  // A full sheet hides the map (shell.css). Focus inside it moves to the sheet's grip, a visible control, so it is not
  // left on a hidden element (the grip is not drawn at 768 px and up, where the map stays). planning#352: a drop to
  // peek aligns the content at once, so it moves with the sheet (and under reduced motion, with no transition, this
  // is the only alignment); the transition's end aligns it again at the final height. planning#355: also when the map
  // layout's sheet appears, which has no height transition to align at its end.
  settle: (snap, drawn, app, panel) => {
    const shell = mounted(app);
    if (snap === "full" && shell.querySelector(".app__map")?.contains(document.activeElement))
      shell.querySelector<HTMLElement>(".panel__grip")?.focus();
    if (snap === "peek" && drawn) align(mounted(panel));
  },
  // planning#301 (WCAG 2.4.11): focus moved into the content while the sheet was taller can end up under the tab bar
  // once the sheet has shrunk; when the height change ends it is scrolled back into view.
  settled: (event: TransitionEvent<HTMLElement>) => {
    if (event.target === event.currentTarget) align(event.currentTarget);
  },
  // Slice-agnostic rule: keyboard focus entering the content of a peeking sheet opens it to half, so a keyboard user
  // never sits in a clipped control. planning#355: a floating top card sits outside the sheet's height, and a peeking
  // sheet already shows its key content (a result's heading), so focus in either keeps the peek. The rule holds on
  // every route; only Nearby (the map layout) draws a top card or marks key content today.
  focus: (event: FocusEvent<HTMLElement>, snap, setSnap) => {
    const kept = event.target.closest(`.top-card,${SHEET_KEY_SELECTOR}`);
    // The scroller itself is not content. planning#372: Safari does not focus a button that is pressed, it focuses the
    // scroller round it, so a press on a mode or on Swap would otherwise raise the sheet. The skip link asks for it.
    const content = event.target !== event.currentTarget;
    const skipped =
      event.relatedTarget instanceof Element && event.relatedTarget.matches(".skip-link");
    if (snap === "peek" && (content || skipped) && !kept) setSnap("half");
    // Focus scrolls its element into view.
    seen = content ? event.target : null;
    if (seen !== null) keepInView(event.currentTarget, seen);
  },
  // The rider scrolled the focused element out of view; a scroll while the sheet resizes is the resize's.
  scroll: (event: UIEvent<HTMLElement>) => {
    const own = seen?.getBoundingClientRect();
    const box = event.currentTarget.getBoundingClientRect();
    if (own && !event.currentTarget.parentElement?.getAnimations().length)
      if (own.bottom <= box.top || own.top >= box.bottom) seen = null;
  },
  // Effects run after the refs are attached, so both elements exist here; an unmount restores the sheet.
  mount: (app, panel) => {
    const shell = mounted(app);
    const panelElement = mounted(panel);
    return () => clearDrag(shell, panelElement);
  },
  down: (event, scope) => {
    if (scope.drag.current !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    scope.dragged.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const height = mounted(scope.panel).getBoundingClientRect().height;
    scope.drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: height,
      moved: false,
      height,
    };
  },
  move: (event, scope) => {
    const current = scope.drag.current;
    if (current?.pointerId !== event.pointerId) return;
    const delta = current.startY - event.clientY;
    if (!current.moved) {
      if (Math.abs(delta) <= DRAG_THRESHOLD_PX) return;
      current.moved = true;
      mounted(scope.panel).setAttribute("data-dragging", "");
    }
    current.height = clampHeight(
      current.startHeight + delta,
      window.innerHeight,
      scope.hasNav,
      peekOf(mounted(scope.panel)),
      safeBottomOf(mounted(scope.panel), scope.hasNav),
      fullOf(mounted(scope.panel)),
    );
    mounted(scope.app).style.setProperty("--sheet-h", `${current.height}px`);
  },
  finish,
  // A drag ends with a click on the grip; it must not also cycle the snap.
  tap: (scope) => {
    if (scope.dragged.current) scope.dragged.current = false;
    else scope.setSnap(cycleSnap(scope.snap));
  },
  key: (event: KeyboardEvent<HTMLElement>, scope) => {
    // A keyboard press after a drag that ended off the grip (so no click cleared the flag) still acts.
    scope.dragged.current = false;
    const next = keySnap(event.key, scope.snap);
    if (next === null) return;
    event.preventDefault();
    scope.setSnap(next);
  },
  smaller: (scope) => scope.setSnap(smallerSnap(scope.snap)),
  larger: (scope) => scope.setSnap(largerSnap(scope.snap)),
};

/** Fills `sheetActions`; `lazy-hooks.ts` calls it with the route table, and the web tests' setup once per file. */
export function startSheetActions(): void {
  Object.assign(sheetActions, actions);
}
