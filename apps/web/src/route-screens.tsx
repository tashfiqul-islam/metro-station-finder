import { Activity, useEffect, useRef, useState } from "react";
import type { Dispatch, ReactNode, SetStateAction } from "react";

import { useHydrated } from "./hydrated";
import { Pending, lazyFeature } from "./lazy-feature";
import type { FeatureLoader, SettledCache } from "./lazy-feature";
import { arrivalFocus, useNavigations } from "./navigation";
import { MapOverlayContext } from "./shell/map/overlay-context";
import type { MapOverlay } from "./shell/map/overlay-context";
import { mounted } from "./shell/mounted";

/**
 * How `AppRoutes` draws a routed screen (METRO-159, METRO-169, ADR-0028). It loads with the route table, through
 * `routes.tsx`, not with the entry: none of it runs before a table is in (planning#207).
 */
/** What `AppRoutes` hands a route's loaded component: the route's own query string. */
export interface RouteProps {
  readonly search: string;
}

/** The part of a route this module draws: its path and the loader of its screen (`AppRoute` in `routes.tsx`). */
interface ScreenRoute {
  readonly path: string;
  readonly load: FeatureLoader<RouteProps>;
}

/** Each visited route's map overlay, by path. */
export type Overlays = Readonly<Partial<Record<string, MapOverlay>>>;

/**
 * Stylesheet links that have loaded or failed. A failed, blocked or disabled link keeps `sheet === null` and never
 * fires again, so a link is in flight only while it has `sheet === null`, is enabled and has settled neither way.
 * `load` and `error` do not bubble, but they pass the document in the capture phase. Recorded from when the route
 * table loads; a link that failed before that is covered by the bound below.
 */
const settledSheets = new WeakSet<EventTarget>();
for (const type of ["load", "error"])
  document.addEventListener(
    type,
    ({ target }) => target !== null && settledSheets.add(target),
    true,
  );

/**
 * The longest wait for stylesheets in flight before focus goes ahead anyway. A screen's stylesheets are a few KB from
 * our own origin and normally arrive in tens of milliseconds; 1 s leaves room for a slow phone network and stays
 * short enough that a rider is never left without focus for long if a sheet hangs (WebKit may then drop the focus,
 * the rarer failure, rather than never giving it).
 */
const SHEET_WAIT_MS = 1000;

const inFlightSheets = (): HTMLLinkElement[] =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter(
    (link) => link.sheet === null && !link.disabled && !settledSheets.has(link),
  );

/** Settles once every given stylesheet has loaded or failed, or after `SHEET_WAIT_MS`, whichever is first. */
function sheetsSettled(links: readonly HTMLLinkElement[]): Promise<unknown> {
  return Promise.race([
    Promise.all(
      links.map(
        (link) =>
          new Promise((resolve) => {
            link.addEventListener("load", resolve, { once: true });
            link.addEventListener("error", resolve, { once: true });
          }),
      ),
    ),
    new Promise((resolve) => setTimeout(resolve, SHEET_WAIT_MS)),
  ]);
}

/**
 * The longest a screen waits for its loaded stylesheets to apply. Longer than a slow phone network takes to finish
 * the few KB of deferred shell CSS already requested (1 s was not, on a loaded machine); short enough that a sheet
 * that never settles cannot leave the rider on "Loading".
 */
const APPLY_WAIT_MS = 5000;
/** How long the applied-sheet check waits for a frame before it checks again anyway. */
const FRAME_FALLBACK_MS = 100;

/**
 * Settles once every stylesheet that has loaded applies, checked each frame (each 100 ms without frames), or after
 * `APPLY_WAIT_MS` (planning#254). Vite resolves a screen's import after its stylesheets' `load` events, but WebKit applies no newly
 * loaded sheet while another stylesheet link is still loading (a deferred shell part's): it keeps it out of
 * `document.styleSheets`, and a screen drawn then shows unstyled until the last one settles. Elsewhere a loaded sheet
 * is already applied and nothing waits.
 */
export async function sheetsApplied(until = performance.now() + APPLY_WAIT_MS): Promise<void> {
  const applied = new Set<StyleSheet>(document.styleSheets);
  const pending = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].some(
    ({ sheet }) => sheet !== null && !applied.has(sheet),
  );
  if (pending && performance.now() <= until) {
    // The next frame, or a timer when no frame comes: WebKit draws no frame for a page another page has covered,
    // and a check left waiting for one held a deferred shell part back past the cap (planning#319).
    await new Promise((resolve) => {
      requestAnimationFrame(resolve);
      setTimeout(resolve, FRAME_FALLBACK_MS);
    });
    await sheetsApplied(until);
  }
}

/**
 * The screen once its chunk has loaded, in a `display: contents` box so the layout is the screen's own. After a
 * navigation (not on the first load) it moves focus to the screen's `h1`: when the screen first mounts, and again
 * each time it is shown, because a hidden `Activity` destroys its effects and showing it re-creates them.
 */
function Arrival({ children }: { readonly children: ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const navigations = useNavigations();
  // The prerendered `/` (ADR-0037): React adopts the screen after the shell, at low priority (its `Activity` hydrates
  // as a boundary of its own), and its controls respond only then. Busy until it has, so assistive technology and the
  // journeys know; a screen React draws itself is never busy.
  const hydrated = useHydrated();
  useEffect(() => {
    let live = true;
    if (navigations > 0) {
      const heading = mounted(box).querySelector("h1");
      if (heading === null) throw new Error("A routed screen has no h1");
      // Focusable by script only: the heading never becomes a Tab stop.
      heading.tabIndex = -1;
      // A navigation may name its own target in the screen (planning#195); the heading is the fallback.
      const target = arrivalFocus();
      const into =
        (target === null ? null : mounted(box).querySelector<HTMLElement>(target)) ?? heading;
      // Another route still loading may have stylesheets in flight (Vite adds a screen's CSS before its chunk
      // runs). While one is, WebKit leaves this just-shown screen unstyled: the heading takes focus and loses it to
      // the body once the sheet arrives (planning#192). So focus waits for every sheet in flight, loaded or failed;
      // a later navigation hides this screen, and the cleanup drops the wait, so the last navigation wins. If the
      // rider moves focus during the wait, it stays where they put it.
      const inFlight = inFlightSheets();
      const before = document.activeElement;
      if (inFlight.length === 0) into.focus();
      else
        void sheetsSettled(inFlight).then(() => {
          const now = document.activeElement;
          return live && (now === before || now === null || now === document.body) && into.focus();
        });
    }
    return () => {
      live = false;
    };
  }, [navigations]);
  return (
    <div className="screen" ref={box} aria-busy={hydrated ? undefined : true}>
      {children}
    </div>
  );
}

/**
 * A route's pending state. After a navigation the route status names the screen, so the pending text is shown but
 * not announced: one navigation, one announcement (planning#160). The first load has no route status, so there the
 * pending status speaks; the route table's pending box before it is silent (planning#207), so it speaks once.
 */
function RoutePending(): ReactNode {
  return <Pending quiet={useNavigations() > 0} />;
}

interface KeptProps {
  readonly route: ScreenRoute;
  /** The page's screen imports (planning#259); `AppRoutes` starts the first one before the table's commit. */
  readonly screens: SettledCache<RouteProps>;
  readonly search: string;
  readonly shown: boolean;
  readonly setOverlays: Dispatch<SetStateAction<Overlays>>;
}

/**
 * One visited screen, kept alive while another shows. Its overlay setter is bound to its own path, so even a
 * late call while it is hidden stores the overlay under its route and never draws on the shown one. Until its import
 * settles it shows the route's pending state outside any Suspense boundary (planning#244, planning#259); a failed one
 * is drawn through a lazy boundary over the same rejected import, which shows the fixed failure region without asking
 * for the chunk again (planning#276). A settled screen never changes form, so it never loses its state.
 */
export function Kept({
  route: { path, load },
  screens,
  search,
  shown,
  setOverlays,
}: KeptProps): ReactNode {
  const [Loaded, setLoaded] = useState(() => screens.get(load));
  const [Failed] = useState(() =>
    lazyFeature(() => screens.started(load), undefined, <RoutePending />),
  );
  useEffect(() => {
    void screens.load(load).then((settled) => setLoaded(() => settled));
  }, [screens, load]);
  return (
    <MapOverlayContext
      value={(overlay: MapOverlay) => setOverlays((now) => ({ ...now, [path]: overlay }))}
    >
      <Activity mode={shown ? "visible" : "hidden"}>
        {Loaded === undefined ? (
          <RoutePending />
        ) : Loaded === null ? (
          <Failed search={search} />
        ) : (
          <Arrival>
            <Loaded search={search} />
          </Arrival>
        )}
      </Activity>
    </MapOverlayContext>
  );
}
