import { Activity, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from "react";

import { MapsProvider } from "./adapters/maps/provider";
import { Pending, lazyFeature } from "./lazy-feature";
import {
  matchRoute,
  navigate,
  setRoutePaths,
  useNavigations,
  usePathname,
  useSearch,
} from "./navigation";
import type { AppRoute, RouteProps, RouteTable } from "./routes";
import { AppShell } from "./shell/AppShell";
import { MapOverlayContext } from "./shell/map/overlay-context";
import type { MapOverlay } from "./shell/map/overlay-context";
import { mounted } from "./shell/mounted";

interface AppRoutesProps {
  /** The route table; the app's own by default, loaded lazily. A test passes its own. */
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

/**
 * A route's pending state. After a navigation the route status names the screen, so the pending text is shown but
 * not announced: one navigation, one announcement (planning#160). The first load has no route status, so there
 * the pending status speaks.
 */
function RoutePending(): ReactNode {
  return <Pending quiet={useNavigations() > 0} />;
}

const toEntry = (route: AppRoute): Entry => ({
  ...route,
  Screen: lazyFeature(
    async () => {
      const { default: Screen } = await route.load();
      return {
        default: (props: RouteProps) => (
          <Arrival>
            <Screen {...props} />
          </Arrival>
        ),
      };
    },
    undefined,
    <RoutePending />,
  ),
});

interface TableGateProps {
  readonly onTable: (routes: RouteTable) => void;
}

/**
 * The app's own route table is a lazy chunk (planning#207): its titles, tabs, icons and screen loaders, with Vite's
 * preload list for each screen, stay out of the entry, so a new screen does not grow the first visit. The gate
 * fetches it on the first render and shows the route's pending state meanwhile, then hands the table over; when its
 * chunk cannot be fetched it shows the fixed failure region, as a screen does (ADR-0020).
 */
const TableGate = lazyFeature<TableGateProps>(
  async () => {
    const { routes } = await import("./routes");
    return {
      default: function TableLoaded({ onTable }: TableGateProps): ReactNode {
        useEffect(() => {
          onTable(routes);
        }, [onTable]);
        return <RoutePending />;
      },
    };
  },
  undefined,
  <RoutePending />,
);

/**
 * The shell's one map layer (planning#177, ADR-0030): its own lazy chunk, loaded once, silent while it loads (the
 * screen announces the page's one status), with the fixed failure region when its chunk cannot be fetched.
 */
const MapLayer = lazyFeature(() => import("./shell/map/MapLayer"), undefined, null);

/** The section nav, a deferred shell part (ADR-0029): loaded after first paint, silent while it loads. */
const SectionNav = lazyFeature(
  async () => ({ default: (await import("./shell/SectionNav")).SectionNav }),
  undefined,
  null,
);

/** Each visited route's map overlay, by path. */
type Overlays = Readonly<Partial<Record<string, MapOverlay>>>;

interface KeptProps {
  readonly entry: Entry;
  readonly search: string;
  readonly shown: boolean;
  readonly setOverlays: Dispatch<SetStateAction<Overlays>>;
}

/**
 * One visited screen, kept alive while another shows. Its overlay setter is bound to its own path, so even a
 * late call while it is hidden stores the overlay under its route and never draws on the shown one.
 */
function Kept({ entry: { path, Screen }, search, shown, setOverlays }: KeptProps): ReactNode {
  return (
    <MapOverlayContext
      value={(overlay: MapOverlay) => setOverlays((now) => ({ ...now, [path]: overlay }))}
    >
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
 * overlay of the shown route only (planning#177, ADR-0030). Until the app's own table has loaded (planning#207) the
 * shell is drawn with the route's pending state, and with room for the section nav: that table has several tabs.
 */
export function AppRoutes({ routes: given }: AppRoutesProps) {
  const [loaded, setLoaded] = useState<RouteTable | null>(null);
  const routes = given ?? loaded;
  const tabs = useMemo(
    () => (routes ?? []).flatMap(({ path, nav }) => (nav === undefined ? [] : [{ path, nav }])),
    [routes],
  );
  const entries = useMemo((): readonly [Entry, ...Entry[]] | null => {
    if (routes === null) return null;
    const [head, ...tail] = routes;
    return [toEntry(head), ...tail.map(toEntry)];
  }, [routes]);
  const pathname = usePathname();
  const search = useSearch();
  const navigations = useNavigations();
  const route = entries === null ? null : matchRoute(entries, pathname);
  const accepted = route?.accepts(search) ?? true;
  const own = accepted ? search : "";

  /** The visited routes, by path, with the query string each was last shown with. */
  const [visited, setVisited] = useState<ReadonlyMap<string, string>>(new Map());
  /** Each visited route's map overlay, by path (`useMapOverlay` sends only a changed one). */
  const [overlays, setOverlays] = useState<Overlays>({});

  // Adjusting state during render, as React documents for this.
  if (route !== null && visited.get(route.path) !== own)
    setVisited(new Map(visited).set(route.path, own));

  // Before any effect or click can navigate: `navigate` goes only to this table's paths.
  useLayoutEffect(() => {
    setRoutePaths(routes?.map(({ path }) => path) ?? []);
    return () => setRoutePaths([]);
  }, [routes]);
  const title = route?.title;
  useEffect(() => {
    if (title !== undefined) document.title = title;
  }, [title]);
  // A refused query never stays in the address bar or in history; the URL becomes the route's own path.
  const shownPath = route?.path;
  useEffect(() => {
    if (!accepted && shownPath !== undefined) navigate(shownPath, { replace: true });
  }, [accepted, shownPath]);

  return (
    <MapsProvider>
      {/* An overlay belongs to the route that set it; another route never shows it. */}
      {/* The nav is drawn once two routes are tabs (planning#160); with one there is nothing to switch to. The
        shell's geometry follows whether a nav is wanted, not whether its chunk has loaded, so the sheet never
        jumps. */}
      <AppShell
        map={<MapLayer overlay={shownPath === undefined ? undefined : overlays[shownPath]} />}
        nav={
          // `null` keeps the nav's room while the app's own table loads; `undefined` draws no nav.
          routes === null ? null : tabs.length < 2 ? undefined : (
            <SectionNav
              items={tabs.map(({ path, nav }) => ({
                href: path,
                label: nav.label,
                icon: nav.icon,
                current: path === shownPath,
              }))}
            />
          )
        }
      >
        <output className="visually-hidden route-status">{navigations === 0 ? "" : title}</output>
        {entries === null ? <TableGate onTable={setLoaded} /> : null}
        {entries?.map((entry) => {
          const kept = visited.get(entry.path);
          // A route not visited yet renders nothing, so its chunk is not fetched.
          return kept === undefined ? null : (
            <Kept
              key={entry.path}
              entry={entry}
              search={kept}
              shown={entry.path === shownPath}
              setOverlays={setOverlays}
            />
          );
        })}
      </AppShell>
    </MapsProvider>
  );
}
