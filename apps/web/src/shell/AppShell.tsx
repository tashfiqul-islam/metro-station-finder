import { createContext, useEffect, useMemo, useRef, useState } from "react";
import type {
  FocusEvent,
  KeyboardEvent,
  PointerEvent,
  ReactElement,
  ReactNode,
  TransitionEvent,
  UIEvent,
} from "react";

import { useHydrated } from "../hydrated";
import { lazyFeature } from "../lazy-feature";
import { ThemeToggle } from "../theme/ThemeToggle";
import { Brand } from "./Brand";
import { shellCopy } from "./copy";
import type { Snap } from "./sheet";
import { ToastLive, ToastProvider, ToastRegion } from "./toast";

/** Draws nothing: what the offline chip becomes when its chunk cannot be loaded. */
const NoChip = (): null => null;

/**
 * The offline chip loads after first paint. It is mounted at once, so its chunk is fetched while the page is still
 * online. A status fails quietly: a chunk that cannot be loaded draws nothing, never a failure region or a Tab stop
 * in the header.
 */
const OfflineChip = lazyFeature(
  () => import("./OfflineChip").catch(() => ({ default: NoChip })),
  undefined,
  null,
);

/** A drag in progress on the grip. */
interface Drag {
  readonly pointerId: number;
  readonly startY: number;
  readonly startHeight: number;
  moved: boolean;
  height: number;
}

type ElementRef = { readonly current: HTMLElement | null };

/** What a handle's action reads and writes: the shown snap, the shell's elements and the handle's own drag state. */
export interface SheetScope {
  readonly snap: Snap;
  readonly setSnap: (snap: Snap) => void;
  readonly app: ElementRef;
  readonly panel: ElementRef;
  /** A section nav is drawn, so the sheet leaves room for the tab bar under it. */
  readonly hasNav: boolean;
  readonly drag: { current: Drag | null };
  /** A drag ends with a click on the grip; it must not also cycle the snap. */
  readonly dragged: { current: boolean };
}

/** The sheet's behaviour (`sheet-actions.ts`): its drag, snap changes and content alignment. */
export interface SheetActions {
  readonly settle: (snap: Snap, drawn: boolean, app: ElementRef, panel: ElementRef) => void;
  readonly settled: (event: TransitionEvent<HTMLElement>) => void;
  readonly focus: (
    event: FocusEvent<HTMLElement>,
    snap: Snap,
    setSnap: (snap: Snap) => void,
  ) => void;
  readonly scroll: (event: UIEvent<HTMLElement>) => void;
  readonly mount: (app: ElementRef, panel: ElementRef) => () => void;
  readonly down: (event: PointerEvent<HTMLElement>, scope: SheetScope) => void;
  readonly move: (event: PointerEvent<HTMLElement>, scope: SheetScope) => void;
  readonly finish: (event: PointerEvent<HTMLElement>, scope: SheetScope) => void;
  readonly tap: (scope: SheetScope) => void;
  readonly key: (event: KeyboardEvent<HTMLElement>, scope: SheetScope) => void;
  readonly smaller: (scope: SheetScope) => void;
  readonly larger: (scope: SheetScope) => void;
}

/**
 * The sheet's behaviour loads with the route table, so the entry holds only the sheet's markup and state. Empty until
 * `sheet-actions.ts` fills it; a page whose route table could not load has a sheet that does not move.
 */
export const sheetActions: Partial<SheetActions> = {};

export interface Sheet {
  readonly snap: Snap;
  /**
   * Slices apply their own snap rules (typing in search: full; a result or error: half; "show on map": peek).
   * The shell itself only opens a peeking sheet to half when focus enters its content.
   */
  readonly setSnap: (snap: Snap) => void;
  /**
   * In the map layout the screen says whether it has sheet content; with none no sheet is drawn and the map owns the
   * screen. Other layouts always draw their sheet and ignore it.
   */
  readonly setSheetShown: (shown: boolean) => void;
}

/** The sheet state for a slice, read with `useSheet` (`use-sheet.ts`). */
export const SheetContext = createContext<Sheet | null>(null);

/**
 * How the shell draws the shown screen. `"map"`: the map owns the screen, the screen floats its own top card, and the
 * sheet is drawn only while the screen has content for it.
 */
export type ShellLayout = "map";

interface AppShellProps {
  readonly children: ReactNode;
  /** Accessible name of the `main` landmark (the screen name). */
  readonly label?: string;
  /** Replaces the default logo and Home link at the start of the header. */
  readonly brand?: ReactNode;
  /** Slot in the controls cluster before the theme button, for the command-palette trigger. */
  readonly actions?: ReactNode;
  /** The section navigation (`SectionNav`); `AppRoutes` passes one from two routes. Left out, none is drawn. */
  readonly nav?: ReactNode;
  /** Map region slot. */
  readonly map?: ReactNode;
  readonly initialSnap?: Snap;
  /** The shown route's layout; left out, the screen sits in the panel over the map. */
  readonly layout?: ShellLayout | undefined;
}

// Static, so module-level: the React Compiler adds no per-instance cache for them.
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
 * The layout shell: header (brand, offline chip and the "App controls" cluster), optional section nav, one `main`
 * panel that is a bottom sheet below 768 px and a sidebar above, a map slot and a toast region. DOM order is header,
 * nav, main, map, toast region, which is also the focus order. It holds mechanism only; screens and their copy belong
 * to the slices.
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
  // The lazy parts (chip, palette trigger, nav, map) mount once the page is React's own: the prerendered markup holds
  // no Suspense boundary.
  const hydrated = useHydrated();

  const handle = (
    <PanelHandle snap={snap} setSnap={setSnap} app={app} panel={panel} hasNav={nav !== undefined} />
  );

  // A full sheet moves focus off the hidden map; a peeking one aligns its content (`sheet-actions.ts`).
  const sheetDrawn = !mapLayout || sheetShown;
  useEffect(() => {
    sheetActions.settle?.(snap, sheetDrawn, app, panel);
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
          {/* The first Tab stop moves focus past the header and the tabs into the content. The click handler
              focuses it, so the URL keeps no fragment and the router sees no change. */}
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
            // Focus moved into the content while the sheet was taller can end up under the tab bar once the sheet has
            // shrunk (WCAG 2.4.11). When the height change ends it is scrolled back into view, unless the rider
            // scrolled it away. Under reduced motion there is no transition and the focus scroll already sees the new
            // height.
            onTransitionEnd={(event) => sheetActions.settled?.(event)}
          >
            {mapLayout ? null : handle}
            {/* Keyboard focus entering the content of a peeking sheet opens it to half, so a keyboard user never
                sits in a clipped control. Other snap rules (typing, a result, "show on map") belong to the
                slices, through `useSheet().setSnap`. */}
            <div
              className="panel__scroll"
              id="content"
              tabIndex={-1}
              onFocus={(event) => sheetActions.focus?.(event, snap, setSnap)}
              // A scroll while the sheet's height changes is the resize's, not the rider's.
              onScroll={(event) => sheetActions.scroll?.(event)}
            >
              <div className="panel__body">{children}</div>
            </div>
            {/* In the map layout the screen's top card comes first in the focus order, so the grip follows the
              content; CSS draws it at the top of the sheet. */}
            {mapLayout && sheetShown ? handle : null}
          </main>
          {/* After the panel in the DOM, so the focus order is header, nav, panel, map. The painted stack is set
              by z-index, so the map stays behind them. */}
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
  readonly app: ElementRef;
  readonly panel: ElementRef;
  /** A section nav is drawn, so the sheet leaves room for the tab bar under it. */
  readonly hasNav: boolean;
}

/**
 * The 44 px handle row. Drag writes `--sheet-h` on `.app` through the CSSOM (never a `style` attribute, so the CSP
 * holds) and sets `data-dragging` on the panel; release removes both and sets the nearest snap. One pointer drags at
 * a time, and a cancelled or lost pointer, or an unmount, changes no snap. A tap on the grip cycles peek, half, full.
 * ArrowUp and ArrowDown on the grip, or the two text buttons that show on focus, change the snap without a pointer.
 * Each snap change is announced politely.
 */
function PanelHandle({ snap, setSnap, app, panel, hasNav }: HandleProps): ReactElement {
  const drag = useRef<Drag | null>(null);
  const dragged = useRef(false);
  const scope: SheetScope = { snap, setSnap, app, panel, hasNav, drag, dragged };

  useEffect(() => sheetActions.mount?.(app, panel), [app, panel]);

  const finish = (event: PointerEvent<HTMLElement>): void => sheetActions.finish?.(event, scope);
  return (
    <div className="panel__handle">
      <button
        type="button"
        className="panel__snap panel__snap--down"
        onClick={() => sheetActions.smaller?.(scope)}
      >
        {shellCopy.smaller}
      </button>
      <button
        type="button"
        className="panel__grip"
        aria-label={shellCopy.gripLabel(shellCopy.snapName[snap])}
        onPointerDown={(event) => sheetActions.down?.(event, scope)}
        onPointerMove={(event) => sheetActions.move?.(event, scope)}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={finish}
        onClick={() => sheetActions.tap?.(scope)}
        onKeyDown={(event) => sheetActions.key?.(event, scope)}
      />
      <button
        type="button"
        className="panel__snap panel__snap--up"
        onClick={() => sheetActions.larger?.(scope)}
      >
        {shellCopy.larger}
      </button>
      <output className="visually-hidden">{shellCopy.snapStatus(shellCopy.snapName[snap])}</output>
    </div>
  );
}
