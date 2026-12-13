import {
  Activity,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentType, ReactNode } from "react";

import { MapsProvider } from "./adapters/maps/provider";
import { lazyFeature } from "./lazy-feature";
import { navigate, setRoutePaths, useNavigations, usePathname, useSearch } from "./navigation";
import { matchRoute, routes as appRoutes } from "./routes";
import type { AppRoute, RouteProps, RouteTable } from "./routes";
import { AppShell } from "./shell/AppShell";
import { MapOverlayContext, NO_OVERLAY, sameOverlay } from "./shell/map/overlay";
import type { MapOverlay } from "./shell/map/overlay";
import { mounted } from "./shell/mounted";

interface AppRoutesProps {
  /** The route table; the app's own by default. A test passes its own. */
  readonly routes?: RouteTable;
}

interface Entry extends AppRoute {
  /** The route's lazy boundary: one chunk, loaded when the route first shows. */
  readonly Screen: ComponentType<RouteProps>;
}

/**
 * The screen once its chunk has loaded, in a `display: contents` box so the layout is the screen's own. After a
 * navigation (not on the first load) it moves focus to the screen's `h1`: when the screen first mounts, and again
 * each time it is shown, because a hidden `Activity` destroys its effects and showing it re-creates them.
 */
function Arrival({ children }: { readonly children: ReactNode }): ReactNode {
  const box = useRef<HTMLDivElement>(null);
  const navigations = useNavigations();
  useEffect(() => {
    if (navigations === 0) return;
    const heading = mounted(box).querySelector("h1");
    if (heading === null) throw new Error("A routed screen has no h1");
    // Focusable by script only: the heading never becomes a Tab stop.
    heading.tabIndex = -1;
    heading.focus();
  }, [navigations]);
  return (
    <div className="screen" ref={box}>
      {children}
    </div>
  );
}

const toEntry = (route: AppRoute): Entry => ({
  ...route,
  Screen: lazyFeature(async () => {
    const { default: Screen } = await route.load();
    return {
      default: (props: RouteProps) => (
        <Arrival>
          <Screen {...props} />
        </Arrival>
      ),
    };
  }),
});

/**
 * The shell's one map layer (planning#177, ADR-0030): its own lazy chunk, loaded once, silent while it loads (the
 * screen announces the page's one status), with the fixed failure region when its chunk cannot be fetched.
 */
const MapLayer = lazyFeature(() => import("./shell/map/MapLayer"), undefined, null);

interface KeptProps {
  readonly entry: Entry;
  readonly search: string;
  readonly shown: boolean;
  readonly setOverlay: (path: string, overlay: MapOverlay) => void;
}

/** One visited screen, kept alive while another shows. Its map overlay setter is its own, stable for its path. */
function Kept({ entry, search, shown, setOverlay }: KeptProps): ReactNode {
  const { path, Screen } = entry;
  const setOwn = useCallback(
    (overlay: MapOverlay) => setOverlay(path, overlay),
    [path, setOverlay],
  );
  return (
    <MapOverlayContext value={setOwn}>
      <Activity mode={shown ? "visible" : "hidden"}>
        <Screen search={search} />
      </Activity>
    </MapOverlayContext>
  );
}

/**
 * Wiring only (METRO-159, METRO-169, ADR-0028): the shell and every screen visited so far. The current one is
 * visible; the others stay mounted under a hidden `Activity`, so they keep their state (typed text, a result)
 * while their effects, and so their subscriptions, are gone. Each keeps the query string it
 * was last shown with. A query the route refuses is dropped from the URL in place. The document title follows
 * the route, and a polite status announces it after each navigation. Every route gets its own lazy boundary from
 * its loader, so a failure or a render error is handled as in `lazy-feature.tsx`. One Maps provider sits above
 * every screen and one map layer fills the shell's map slot, mounted once and kept across routes; it draws the
 * overlay of the shown route only (planning#177, ADR-0030).
 */
export function AppRoutes({ routes = appRoutes }: AppRoutesProps) {
  const entries = useMemo((): readonly [Entry, ...Entry[]] => {
    const [head, ...tail] = routes;
    return [toEntry(head), ...tail.map(toEntry)];
  }, [routes]);
  const pathname = usePathname();
  const search = useSearch();
  const navigations = useNavigations();
  const route = matchRoute(entries, pathname);
  const accepted = route.accepts(search);
  const own = accepted ? search : "";

  /** The visited routes, by path, with the query string each was last shown with. */
  const [visited, setVisited] = useState<ReadonlyMap<string, string>>(new Map());
  /** Each visited route's map overlay, by path. An unchanged overlay keeps the state as it is (no re-render). */
  const [overlays, setOverlays] = useState<ReadonlyMap<string, MapOverlay>>(new Map());
  const setOverlay = useCallback((path: string, overlay: MapOverlay) => {
    setOverlays((now) => {
      const old = now.get(path);
      return old !== undefined && sameOverlay(old, overlay) ? now : new Map(now).set(path, overlay);
    });
  }, []);
  // Adjusting state during render, as React documents for this.
  if (visited.get(route.path) !== own) setVisited(new Map(visited).set(route.path, own));

  // Before any effect or click can navigate: `navigate` goes only to this table's paths.
  useLayoutEffect(() => {
    setRoutePaths(routes.map(({ path }) => path));
    return () => setRoutePaths([]);
  }, [routes]);
  useEffect(() => {
    document.title = route.title;
  }, [route.title]);
  // A refused query never stays in the address bar or in history; the URL becomes the route's own path.
  useEffect(() => {
    if (!accepted) navigate(route.path, { replace: true });
  }, [accepted, route.path]);

  // An overlay belongs to the route that set it; another route never shows it.
  const overlay = overlays.get(route.path) ?? NO_OVERLAY;
  return (
    <MapsProvider>
      <AppShell map={<MapLayer overlay={overlay} />}>
        <output className="visually-hidden route-status">
          {navigations === 0 ? "" : route.title}
        </output>
        {entries.map((entry) => {
          const kept = visited.get(entry.path);
          // A route not visited yet renders nothing, so its chunk is not fetched.
          return kept === undefined ? null : (
            <Kept
              key={entry.path}
              entry={entry}
              search={kept}
              shown={entry.path === route.path}
              setOverlay={setOverlay}
            />
          );
        })}
      </AppShell>
    </MapsProvider>
  );
}
