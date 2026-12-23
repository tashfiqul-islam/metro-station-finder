import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent, ReactElement, ReactNode, TransitionEvent, UIEvent } from "react";

import { useHydrated } from "../hydrated";
import { lazyFeature } from "../lazy-feature";
import { ThemeToggle } from "../theme/ThemeToggle";
import { Brand } from "./Brand";
import { shellCopy } from "./copy";
import { mounted } from "./mounted";
import {
  DRAG_THRESHOLD_PX,
  SHEET_KEY_SELECTOR,
  clampHeight,
  cycleSnap,
  keySnap,
  largerSnap,
  nearestSnap,
  smallerSnap,
} from "./sheet";
import type { Snap } from "./sheet";
import { ToastLive, ToastProvider, ToastRegion } from "./toast";

/** Draws nothing: what the offline chip becomes when its chunk cannot be loaded. */
const NoChip = (): null => null;

/**
 * The offline chip loads after first paint with the deferred shell (ADR-0035): its colours are lazy tokens. It is
 * mounted at once, so its chunk is fetched while the page is still online. A status fails quietly (planning#160
 * review): a chunk that cannot be loaded draws nothing, never a failure region or a Tab stop in the header.
 */
const OfflineChip = lazyFeature(
  () => import("./OfflineChip").catch(() => ({ default: NoChip })),
  undefined,
  null,
);

/**
 * planning#301: the element that took focus in the sheet's content, while the rider has it in view. Module scope,
 * so its handlers below cost the first-visit entry no per-render cache (ADR-0035).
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

/** When the sheet's height change ends, its content is aligned to the new height. */
function alignOnSettle(event: TransitionEvent<HTMLElement>): void {
  if (event.target === event.currentTarget) align(event.currentTarget);
}

/**
 * WebKit's focus scroll ignores `scroll-padding` (planning#356): a control that takes focus in the band the scroller
 * keeps clear at its top, under the brand and the tabs (nav.css), stays covered (WCAG 2.4.11). Scrolling it into view
 * by script honours the padding; elsewhere the browser has already done so and nothing moves. Only keyboard focus
 * (`:focus-visible`) is moved.
 */
function keepClearOfTop(scroller: HTMLElement, focused: Element): void {
  // Keyboard focus only: a tap or click never scrolls, so a press on a half-faded control is never moved away. Read in
  // the next frame: WebKit does not match `:focus-visible` yet while the focus event runs (planning#355).
  requestAnimationFrame(() => {
    if (
      focused.matches(":focus-visible") &&
      focused.getBoundingClientRect().top - scroller.getBoundingClientRect().top <
        Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop)
    )
      focused.scrollIntoView({ block: "nearest" });
  });
}

/** The rider scrolled the focused element out of view; a scroll while the sheet resizes is the resize's. */
function forgetScrolledAway(event: UIEvent<HTMLElement>): void {
  const own = seen?.getBoundingClientRect();
  const box = event.currentTarget.getBoundingClientRect();
  if (own && !event.currentTarget.parentElement?.getAnimations().length)
    if (own.bottom <= box.top || own.top >= box.bottom) seen = null;
}

interface Sheet {
  readonly snap: Snap;
  /**
   * Slices apply their own snap rules (typing in search: full; a result or error: half; "show on map": peek).
   * The shell itself only opens a peeking sheet to half when focus enters its content.
   */
  readonly setSnap: (snap: Snap) => void;
  /**
   * planning#355: in the map layout the screen says whether it has sheet content; with none no sheet is drawn and the
   * map owns the screen. Other layouts always draw their sheet and ignore it.
   */
  readonly setSheetShown: (shown: boolean) => void;
}

const SheetContext = createContext<Sheet | null>(null);

/** The sheet state for a slice. Throws outside `AppShell`, so a misplaced slice fails visibly. */
export function useSheet(): Sheet {
  const sheet = useContext(SheetContext);
  if (sheet === null) throw new Error("useSheet needs AppShell");
  return sheet;
}

/**
 * How the shell draws the shown screen. `"map"` (planning#355, ADR-0042): the map owns the screen, the screen floats
 * its own top card, and the sheet is drawn only while the screen has content for it.
 */
export type ShellLayout = "map";

interface AppShellProps {
  readonly children: ReactNode;
  /** Accessible name of the `main` landmark (the screen name). */
  readonly label?: string;
  /** Replaces the default logo and Home link at the start of the header. */
  readonly brand?: ReactNode;
  /** Slot in the controls cluster before the theme button, for the command-palette trigger (`AppRoutes` passes `PaletteLauncher`, planning#195). */
  readonly actions?: ReactNode;
  /** The section navigation (`SectionNav`); `AppRoutes` passes one from two routes. Left out, none is drawn. */
  readonly nav?: ReactNode;
  /** Map region slot. */
  readonly map?: ReactNode;
  readonly initialSnap?: Snap;
  /** The shown route's layout; left out, the screen sits in the panel over the map. */
  readonly layout?: ShellLayout | undefined;
}

// Static, so module-level: the React Compiler adds no per-instance cache for them (first-visit budget, planning#294).
const headerSpacer = <span className="app-header__spacer" />;
const themeToggle = <ThemeToggle />;
const toasts = (
  <>
    <section className="toast-region" aria-label={shellCopy.toastRegion}>
      <ToastRegion />
    </section>
    <ToastLive />
  </>
);

/**
 * The layout shell (METRO-105, ADR-0021 amendment 8, handoff revision 10): header (brand, offline chip and the
 * "App controls" cluster, with no header bar at any width), optional section nav, one `main` panel that is a bottom sheet
 * below 768 px and a sidebar above, a map slot and a toast region (METRO-158: one toast at a time, `useToast()`). DOM order is header, nav, main, then the map slot and the toast region,
 * which is also the focus order. It holds mechanism only; screens and their copy belong to the slices.
 */
export function AppShell({
  children,
  label,
  brand,
  actions,
  nav,
  map,
  initialSnap = "half",
  layout,
}: AppShellProps): ReactElement {
  const [snap, setSnap] = useState<Snap>(initialSnap);
  // No content until the screen says so: the map layout's first paint (the prerender) draws no sheet.
  const [sheetShown, setSheetShown] = useState(false);
  const app = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);

  const sheet = useMemo(() => ({ snap, setSnap, setSheetShown }), [snap]);
  const mapLayout = layout === "map";
  // The lazy parts (chip, palette trigger, nav, map) mount once the page is React's own: the prerender of `/` holds no
  // Suspense boundary, and they load after first paint anyway (planning#244, ADR-0037).
  const hydrated = useHydrated();

  const handle = (
    <PanelHandle snap={snap} setSnap={setSnap} app={app} panel={panel} hasNav={nav !== undefined} />
  );

  // A full sheet hides the map (shell.css). Focus inside it moves to the sheet's grip, a visible control, so it
  // is not left on a hidden element (the grip is not drawn at 768 px and up, where the map stays).
  useEffect(() => {
    if (snap !== "full") return;
    const shell = mounted(app);
    if (shell.querySelector(".app__map")?.contains(document.activeElement))
      shell.querySelector<HTMLElement>(".panel__grip")?.focus();
  }, [snap]);

  // planning#352: a drop to peek aligns the content at once, so it moves with the sheet (and under reduced motion,
  // with no transition, this is the only alignment); the transition's end aligns it again at the final height.
  // planning#355: also when the map layout's sheet appears, which has no height transition to align at its end.
  const sheetDrawn = !mapLayout || sheetShown;
  useEffect(() => {
    if (snap === "peek" && sheetDrawn) align(mounted(panel));
  }, [snap, sheetDrawn]);

  return (
    <SheetContext value={sheet}>
      <ToastProvider>
        <div
          className={nav === undefined ? "app app--plain" : "app"}
          data-snap={snap}
          data-layout={layout}
          data-sheet={mapLayout && !sheetShown ? "none" : undefined}
          ref={app}
        >
          {/* planning#348 m10: the first Tab stop moves focus past the header and the tabs into the content. The
            click handler focuses it, so the URL keeps no fragment and the router sees no change. */}
          <a
            className="skip-link"
            href="#content"
            onClick={(event) => {
              event.preventDefault();
              document.getElementById("content")?.focus();
            }}
          >
            {shellCopy.skip}
          </a>
          <header className="app-header">
            {brand ?? <Brand />}
            {hydrated && <OfflineChip />}
            {headerSpacer}
            <fieldset className="ctl-cluster" aria-label={shellCopy.controls}>
              {hydrated && actions}
              {themeToggle}
            </fieldset>
          </header>
          {hydrated && nav}
          <main
            className={nav === undefined ? "panel panel--plain" : "panel"}
            id="panel"
            ref={panel}
            aria-label={label}
            // planning#301 (WCAG 2.4.11): focus moved into the content while the sheet was taller (a result focuses
            // its heading as the sheet settles from full to half) can end up under the tab bar once the sheet has
            // shrunk. When the height change ends it is scrolled back into view, unless the rider scrolled it away.
            // Under reduced motion there is no transition and the focus scroll already sees the new height.
            onTransitionEnd={alignOnSettle}
          >
            {mapLayout ? null : handle}
            {/* Slice-agnostic rule: keyboard focus entering the content of a peeking sheet opens it to half, so a
              keyboard user never sits in a clipped control. Typing, a result, "show on map" and the like are
              slice rules (METRO-15) that call `useSheet().setSnap`. */}
            <div
              className="panel__scroll"
              id="content"
              tabIndex={-1}
              onFocus={(event) => {
                // planning#355: in the map layout the top card floats outside the sheet's height, and a peeking sheet
                // already shows its key content (a result's heading), so focus there keeps the map in view.
                // Only Nearby (the map layout) draws a top card or marks key content.
                const kept = event.target.closest(`.top-card,${SHEET_KEY_SELECTOR}`);
                if (snap === "peek" && !kept) setSnap("half");
                // Focus scrolls its element into view; the scroller itself is not content.
                seen = event.target === event.currentTarget ? null : event.target;
                if (seen !== null) keepClearOfTop(event.currentTarget, seen);
              }}
              // A scroll while the sheet's height changes is the resize's, not the rider's.
              // shortcut: an element scrolled out of view is not followed again until it takes focus again.
              onScroll={forgetScrolledAway}
            >
              <div className="panel__body">{children}</div>
            </div>
            {/* In the map layout the screen's top card comes first in the focus order, so the grip follows the
              content; CSS draws it at the top of the sheet. */}
            {mapLayout && sheetShown ? handle : null}
          </main>
          {/* After the panel in the DOM, so the focus order is header, nav, panel, map (handoff). The painted
            stack does not depend on DOM order: the map is z-map (0), the panel z-sheet or z-panel, the header
            z-header, so it stays behind them. */}
          <div className="app__map">
            {map === undefined ? null : <div className="app__map-frame">{hydrated && map}</div>}
          </div>
          {toasts}
        </div>
      </ToastProvider>
    </SheetContext>
  );
}

interface HandleProps {
  readonly snap: Snap;
  readonly setSnap: (snap: Snap) => void;
  readonly app: { readonly current: HTMLElement | null };
  readonly panel: { readonly current: HTMLElement | null };
  /** A section nav is drawn, so the sheet leaves room for the tab bar under it. */
  readonly hasNav: boolean;
}

/** Undoes a drag in the DOM: no `--sheet-h`, no empty style attribute, no `data-dragging`. */
function clearDrag(shell: HTMLElement, panel: HTMLElement): void {
  shell.style.removeProperty("--sheet-h");
  // removeProperty leaves an empty style attribute behind; drop it so the page has none at rest.
  if (shell.style.length === 0) shell.removeAttribute("style");
  panel.removeAttribute("data-dragging");
}

interface Drag {
  readonly pointerId: number;
  readonly startY: number;
  readonly startHeight: number;
  moved: boolean;
  height: number;
}

/**
 * The 44 px handle row. Drag writes `--sheet-h` on `.app` with `style.setProperty` (CSSOM, never a `style`
 * attribute, so the CSP holds) and sets `data-dragging` on the panel; release removes both and sets the
 * nearest snap. One pointer drags at a time: a second finger is ignored. A cancelled or lost pointer, or an
 * unmount, restores the sheet and changes no snap. A tap on the grip cycles peek, half, full. ArrowUp and
 * ArrowDown on the grip, or the two text buttons that show on focus, change the snap without a pointer.
 * Each snap change is announced politely through the status text.
 */
function PanelHandle({ snap, setSnap, app, panel, hasNav }: HandleProps): ReactElement {
  const drag = useRef<Drag | null>(null);
  /** A drag ends with a click on the grip; it must not also cycle the snap. */
  const dragged = useRef(false);

  useEffect(() => {
    // Effects run after the refs are attached, so both elements exist here.
    const shell = mounted(app);
    const panelElement = mounted(panel);
    return () => {
      clearDrag(shell, panelElement);
    };
  }, [app, panel]);

  /**
   * Ends the drag of the event's pointer (events of any other pointer are ignored). Only a release (`pointerup`)
   * sets the nearest snap; a cancelled or lost pointer restores the sheet.
   */
  function finish(event: PointerEvent<HTMLElement>): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    const commit = event.type === "pointerup";
    drag.current = null;
    clearDrag(mounted(app), mounted(panel));
    if (current.moved) {
      dragged.current = true;
      if (commit) {
        // planning#355: in the map layout half sits under the floating card (`--sheet-half`).
        setSnap(
          nearestSnap(
            current.height,
            window.innerHeight,
            hasNav,
            document.querySelector(".top-card")?.getBoundingClientRect().bottom,
          ),
        );
      }
    }
  }

  function down(event: PointerEvent<HTMLElement>): void {
    if (drag.current !== null) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    dragged.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    const height = mounted(panel).getBoundingClientRect().height;
    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: height,
      moved: false,
      height,
    };
  }

  function move(event: PointerEvent<HTMLElement>): void {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    const delta = current.startY - event.clientY;
    if (!current.moved) {
      if (Math.abs(delta) <= DRAG_THRESHOLD_PX) return;
      current.moved = true;
      mounted(panel).setAttribute("data-dragging", "");
    }
    current.height = clampHeight(current.startHeight + delta, window.innerHeight, hasNav);
    mounted(app).style.setProperty("--sheet-h", `${current.height}px`);
  }

  return (
    <div className="panel__handle">
      <button
        type="button"
        className="panel__snap panel__snap--down"
        onClick={() => setSnap(smallerSnap(snap))}
      >
        {shellCopy.smaller}
      </button>
      <button
        type="button"
        className="panel__grip"
        aria-label={shellCopy.gripLabel(shellCopy.snapName[snap])}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onClick={() => {
          if (dragged.current) dragged.current = false;
          else setSnap(cycleSnap(snap));
        }}
        onKeyDown={(event) => {
          // A keyboard press after a drag that ended off the grip (so no click cleared the flag) still acts.
          dragged.current = false;
          const next = keySnap(event.key, snap);
          if (next === null) return;
          event.preventDefault();
          setSnap(next);
        }}
      />
      <button
        type="button"
        className="panel__snap panel__snap--up"
        onClick={() => setSnap(largerSnap(snap))}
      >
        {shellCopy.larger}
      </button>
      <output className="visually-hidden">{shellCopy.snapStatus(shellCopy.snapName[snap])}</output>
    </div>
  );
}
