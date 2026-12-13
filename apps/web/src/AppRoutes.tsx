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

import { lazyFeature } from "./lazy-feature";
import { navigate, setRoutePaths, useNavigations, usePathname, useSearch } from "./navigation";
import { matchRoute, routes as appRoutes } from "./routes";
import type { AppRoute, RouteProps, RouteTable } from "./routes";
import { AppShell } from "./shell/AppShell";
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

interface MapSlot {
  readonly path: string;
  readonly map: ReactNode;
}

interface KeptProps {
  readonly entry: Entry;
  readonly search: string;
  readonly shown: boolean;
  readonly setSlot: (slot: MapSlot) => void;
}

/** One visited screen, kept alive while another shows. Its `setMap` is its own, stable for its path. */
function Kept({ entry, search, shown, setSlot }: KeptProps): ReactNode {
  const { path, Screen } = entry;
  const setMap = useCallback((map: ReactNode) => setSlot({ path, map }), [path, setSlot]);
  return (
    <Activity mode={shown ? "visible" : "hidden"}>
      <Screen setMap={setMap} search={search} />
    </Activity>
  );
}

/**
 * Wiring only (METRO-159, METRO-169, ADR-0028): the shell and every screen visited so far. The current one is
 * visible; the others stay mounted under a hidden `Activity`, so they keep their state (typed text, a result)
 * while their effects, and so their subscriptions and the map they set, are gone. Each keeps the query string it
 * was last shown with. A query the route refuses is dropped from the URL in place. The document title follows
 * the route, and a polite status announces it after each navigation. Every route gets its own lazy boundary from
 * its loader, so a failure or a render error is handled as in `lazy-feature.tsx`. The shell's map slot is filled
 * by the shown screen through `setMap`.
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
  const [slot, setSlot] = useState<MapSlot | null>(null);
  const [shownPath, setShownPath] = useState<string | null>(null);
  // Adjusting state during render, as React documents for this. A new route starts with no map: the one a screen
  // left behind is dropped, so coming back to it (or a route that never sets one) never shows a stale map.
  if (visited.get(route.path) !== own) setVisited(new Map(visited).set(route.path, own));
  if (shownPath !== route.path) {
    setShownPath(route.path);
    setSlot(null);
  }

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

  // A map belongs to the screen that set it; another route never shows it.
  const map = slot?.path === route.path ? slot.map : null;
  return (
    // No map yet, or the screen failed to load: no map frame at all (an empty frame is not a region).
    <AppShell map={map ?? undefined}>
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
            setSlot={setSlot}
          />
        );
      })}
    </AppShell>
  );
}
