import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { PointerEvent, ReactElement, ReactNode, TransitionEvent } from "react";

import { useHydrated } from "../hydrated";
import { lazyFeature } from "../lazy-feature";
import { ThemeToggle } from "../theme/ThemeToggle";
import { Brand } from "./Brand";
import { shellCopy } from "./copy";
import { mounted } from "./mounted";
import {
  DRAG_THRESHOLD_PX,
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
 * The offline chip loads after first paint with the deferred shell (ADR-0029): its colours are lazy tokens. It is
 * mounted at once, so its chunk is fetched while the page is still online. A status fails quietly (planning#160
 * review): a chunk that cannot be loaded draws nothing, never a failure region or a Tab stop in the header.
 */
const OfflineChip = lazyFeature(
  () => import("./OfflineChip").catch(() => ({ default: NoChip })),
  undefined,
  null,
);

interface Sheet {
  readonly snap: Snap;
  /**
   * Slices apply their own snap rules (typing in search: full; a result or error: half; "show on map": peek).
   * The shell itself only opens a peeking sheet to half when focus enters its content.
   */
  readonly setSnap: (snap: Snap) => void;
}

const SheetContext = createContext<Sheet | null>(null);

/** The sheet state for a slice. Throws outside `AppShell`, so a misplaced slice fails visibly. */
export function useSheet(): Sheet {
  const sheet = useContext(SheetContext);
  if (sheet === null) throw new Error("useSheet needs AppShell");
  return sheet;
}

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
}: AppShellProps): ReactElement {
  const [snap, setSnap] = useState<Snap>(initialSnap);
  const app = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  /** The element that took focus in the content, and whether the rider has it in view (planning#301). */
  const focusSeen = useRef<{ element: HTMLElement; inView: boolean } | null>(null);
  /** The sheet's height is changing: scrolls then are the resize's, not the rider's. */
  const resizing = useRef(false);
  const sheet = useMemo(() => ({ snap, setSnap }), [snap]);
  // The lazy parts (chip, palette trigger, nav, map) mount once the page is React's own: the prerender of `/` holds no
  // Suspense boundary, and they load after first paint anyway (planning#244, ADR-0037).
  const hydrated = useHydrated();

  // A full sheet hides the map (shell.css). Focus inside it moves to the sheet's grip, a visible control, so it
  // is not left on a hidden element (the grip is not drawn at 768 px and up, where the map stays).
  useEffect(() => {
    if (snap !== "full") return;
    const shell = mounted(app);
    if (shell.querySelector(".app__map")?.contains(document.activeElement))
      shell.querySelector<HTMLElement>(".panel__grip")?.focus();
  }, [snap]);

  return (
    <SheetContext value={sheet}>
      <ToastProvider>
        <div className={nav === undefined ? "app app--plain" : "app"} data-snap={snap} ref={app}>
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
            // its heading as the sheet settles from full to half) can end up below the shrunk sheet, under the tab
            // bar. When the height change ends the focused element is scrolled back into the visible part, unless
            // the rider has scrolled it out of view since it took focus: they keep their place. Read from focus and
            // scroll events, not from the transition's first frame, which some engines dispatch late. With no
            // transition (reduced motion) the new height is laid out before focus moves, so the focus scroll suffices.
            onTransitionRun={(event) => {
              if (heightChange(event)) resizing.current = true;
            }}
            onTransitionCancel={(event) => {
              if (heightChange(event)) resizing.current = false;
            }}
            onTransitionEnd={(event) => {
              if (!heightChange(event)) return;
              resizing.current = false;
              const focused = focusedContent(mounted(scroll));
              const seen = focusSeen.current;
              if (focused !== null && seen?.element === focused && seen.inView)
                focused.scrollIntoView({ block: "nearest" });
            }}
          >
            <PanelHandle
              snap={snap}
              setSnap={setSnap}
              app={app}
              panel={panel}
              hasNav={nav !== undefined}
            />
            {/* Slice-agnostic rule: keyboard focus entering the content of a peeking sheet opens it to half, so a
              keyboard user never sits in a clipped control. Typing, a result, "show on map" and the like are
              slice rules (METRO-15) that call `useSheet().setSnap`. */}
            <div
              className="panel__scroll"
              ref={scroll}
              tabIndex={-1}
              onFocus={() => {
                if (snap === "peek") setSnap("half");
                // Focus scrolls its element into view.
                const focused = focusedContent(mounted(scroll));
                focusSeen.current = focused === null ? null : { element: focused, inView: true };
              }}
              onScroll={() => {
                const seen = focusSeen.current;
                if (seen !== null && !resizing.current)
                  focusSeen.current = { ...seen, inView: inView(seen.element, mounted(scroll)) };
              }}
            >
              <div className="panel__body">{children}</div>
            </div>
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

/** The sheet's own height transition, not one of a child's that bubbled up. */
function heightChange(event: TransitionEvent<HTMLElement>): boolean {
  // The native event: React 19 gives `transitionrun` a plain synthetic event, without `propertyName`.
  return event.target === event.currentTarget && event.nativeEvent.propertyName === "height";
}

/** The focused element when it is inside the content (not the scroller itself), else null. */
function focusedContent(content: HTMLElement): HTMLElement | null {
  const focused = document.activeElement;
  return focused instanceof HTMLElement && focused !== content && content.contains(focused)
    ? focused
    : null;
}

/** At least part of the element shows in the scroller's box. */
function inView(element: HTMLElement, content: HTMLElement): boolean {
  const own = element.getBoundingClientRect();
  const box = content.getBoundingClientRect();
  return own.bottom > box.top && own.top < box.bottom;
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
      if (commit) setSnap(nearestSnap(current.height, window.innerHeight, hasNav));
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
