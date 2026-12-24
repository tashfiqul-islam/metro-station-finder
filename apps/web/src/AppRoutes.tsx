import { useEffect, useLayoutEffect, useMemo, useState } from "react";

import { MapsProvider } from "./adapters/maps/provider";
import { Pending, lazyFeature, settledCache } from "./lazy-feature";
import {
  matchRoute,
  navigate,
  setRoutePaths,
  useNavigations,
  usePathname,
  useSearch,
} from "./navigation";
import type { Overlays, RouteProps } from "./route-screens";
import type { Kept, RouteTable, routes } from "./routes";
import { AppShell } from "./shell/AppShell";
import { shellCopy } from "./shell/copy";
import type { LauncherProps } from "./shell/palette/PaletteLauncher";

// The trigger-hiding rules apply before the lazy launcher loads, so they are in the entry.
import "./styles/components/palette-launcher.css";

interface AppRoutesProps {
  /** The route table; the app's own by default, loaded lazily. A test passes its own. */
  readonly routes?: RouteTable;
}

/** What the lazy route table module gives `AppRoutes`: the app's table and how a screen is drawn. */
interface TableModule {
  readonly Kept: typeof Kept;
  readonly routes: typeof routes;
}

/** The route table module, or null when its chunk could not be fetched. */
let appTable: Promise<TableModule | null> | null = null;
/** The route table once it and the first screen are in (`startRouteTable`): the first render draws with both. */
let startedTable: TableModule | null = null;
/** The first screen's import, started by `startRouteTable`. Module state, shared by every mount on the page. */
const firstScreens = settledCache<RouteProps>();

/** The first state of every mount: no route visited, no overlay. Read-only, so one value serves all. */
const NONE_VISITED: ReadonlyMap<string, string> = new Map();
const NO_OVERLAYS: Readonly<Overlays> = {};

/**
 * The app's own route table is a lazy chunk, so a new screen does not grow the first visit. The built HTML preloads
 * it (`scripts/build/route-table-preload.ts`) and `main.tsx` starts this import at module evaluation. One import per
 * page; a failed one is null, never a rejection nobody handles.
 */
export function loadRouteTable(): Promise<TableModule | null> {
  appTable ??= import("./routes").then(
    (table) => table,
    () => null,
  );
  return appTable;
}

/**
 * Called once by `main.tsx` (and by the build's prerender of each route): starts the route table import and, as soon
 * as the table is in, the import of the screen at the current path. Settles with the screen, or null when either
 * could not be loaded; a failed screen is reported by its own boundary when it renders.
 */
export async function startRouteTable(): Promise<unknown> {
  const table = await loadRouteTable();
  const screen =
    table && (await firstScreens.load(matchRoute(table.routes, location.pathname).load));
  if (screen) startedTable = table;
  return screen;
}

/** Drawn only when the route table chunk could not be fetched: the fixed failure region of a lazy feature. */
const TableFailed = lazyFeature<Readonly<Record<string, never>>>(
  async () => Promise.reject(new Error("route table")),
  undefined,
  // Silent while its rejection settles: the failure region is the one thing announced.
  <Pending quiet />,
);

/**
 * The shell's one map layer: its own lazy chunk, silent while it loads (the screen announces the page's one status),
 * with the fixed failure region when its chunk cannot be fetched.
 */
const MapLayer = lazyFeature(() => import("./shell/map/MapLayer"), undefined, null);

/** Draws nothing: what the palette launcher becomes when its chunk cannot be loaded. */
const NoLauncher = (): null => null;

/**
 * The command palette's launcher, mounted only once the page is hydrated. Silent while it loads, and one that cannot
 * load draws nothing: never a failure region in the header.
 */
const PaletteLauncher = lazyFeature<LauncherProps>(
  () =>
    import("./shell/palette/PaletteLauncher").then(
      ({ PaletteLauncher: Launcher }) => ({ default: Launcher }),
      () => ({ default: NoLauncher }),
    ),
  undefined,
  null,
);

/** The section nav, a deferred shell part: loaded after first paint, silent while it loads. */
const SectionNav = lazyFeature(
  async () => ({ default: (await import("./shell/SectionNav")).SectionNav }),
  undefined,
  null,
);

/**
 * Wiring only: the shell and every screen visited so far. The current screen is visible; the others stay mounted
 * under a hidden `Activity`, so they keep their state while their effects are gone. Each keeps the query string it
 * was last shown with; a query the route refuses is dropped from the URL in place. The document title follows the
 * route, and a polite status announces it after each navigation.
 *
 * One Maps provider sits above every screen, and one map layer is kept across routes and draws the overlay of the
 * shown route only. Until the route table module has loaded the shell is drawn with a silent pending box and with
 * room for the section nav.
 */
export function AppRoutes({ routes: given }: AppRoutesProps) {
  /**
   * The route table module once loaded, `failed` when its chunk could not be fetched. One already in (a prerendered
   * page) draws in the first render.
   */
  const [table, setTable] = useState<TableModule | "failed" | null>(startedTable);
  /** This page's screen imports, each kept once settled, so `Kept` draws one without its lazy boundary. */
  const [screens] = useState(() => (given ? settledCache<RouteProps>() : firstScreens));
  const module = table === "failed" ? null : table;
  const routes = given ?? module?.routes ?? null;
  // No Suspense boundary for the table: React holds a revealed boundary back for a moment, and the first screen's
  // import would wait for it. The first route's screen import starts in the same chain, so one already in is drawn in
  // the table's own commit, without a pending state.
  useEffect(() => {
    let live = true;
    const start = async () => {
      const loaded = await loadRouteTable();
      if (live) setTable(loaded ?? "failed");
      if (loaded !== null)
        void screens.load(matchRoute(given ?? loaded.routes, window.location.pathname).load);
    };
    void start();
    return () => {
      live = false;
    };
  }, [given, screens]);
  const tabs = useMemo(
    () => (routes ?? []).flatMap(({ path, nav }) => (nav === undefined ? [] : [{ path, nav }])),
    [routes],
  );
  const pathname = usePathname();
  const search = useSearch();
  const navigations = useNavigations();
  const route = routes === null ? null : matchRoute(routes, pathname);
  const accepted = route?.accepts(search) ?? true;
  const own = accepted ? search : "";

  /** The visited routes, by path, with the query string each was last shown with. */
  const [visited, setVisited] = useState(NONE_VISITED);
  /** Each visited route's map overlay, by path (`useMapOverlay` sends only a changed one). */
  const [overlays, setOverlays] = useState(NO_OVERLAYS);

  // Adjusting state during render, as React documents for this.
  if (route !== null && visited.get(route.path) !== own)
    setVisited(new Map(visited).set(route.path, own));

  // Before any effect or click can navigate: `navigate` goes only to this table's paths.
  useLayoutEffect(() => {
    setRoutePaths(routes?.map(({ path }) => path) ?? []);
    return () => setRoutePaths([]);
  }, [routes]);
  const title = route?.title;
  // A layout effect, so a screen's own passive effect can name its page after it (Station detail).
  useLayoutEffect(() => {
    if (title !== undefined) document.title = shellCopy.documentTitle(title);
  }, [title]);
  // A refused query never stays in the address bar or in history; the URL becomes the route's own path.
  const shownPath = route?.path;
  // A layout effect, in the commit's own task: a Back landing before a passive one would have it replace the entry
  // Back landed on.
  useLayoutEffect(() => {
    if (!accepted && shownPath !== undefined) navigate(shownPath, { replace: true });
  }, [accepted, shownPath]);

  return (
    <MapsProvider loadOnOpen={route?.mapLoadsGoogle === true}>
      {/* An overlay belongs to the route that set it; another route never shows it. */}
      {/* The nav is drawn once two routes are tabs. The shell's geometry follows whether a nav is wanted, not
          whether its chunk has loaded, so the sheet never jumps. */}
      <AppShell
        layout={route?.layout}
        actions={
          // The palette's actions show their tab's icon.
          <PaletteLauncher tabs={tabs} />
        }
        map={
          <MapLayer
            overlay={shownPath === undefined ? undefined : overlays[shownPath]}
            loadsGoogle={route?.mapLoadsGoogle}
          />
        }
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
        {module === null || routes === null ? (
          table === "failed" ? (
            <TableFailed />
          ) : (
            // Silent: the screen's pending status that follows is the first load's one announcement.
            <Pending quiet />
          )
        ) : (
          routes.map((screen) => {
            const kept = visited.get(screen.path);
            // A route not visited yet renders nothing, so its chunk is not fetched.
            return kept === undefined ? null : (
              <module.Kept
                key={screen.path}
                route={screen}
                screens={screens}
                search={kept}
                shown={screen.path === shownPath}
                setOverlays={setOverlays}
              />
            );
          })
        )}
      </AppShell>
    </MapsProvider>
  );
}
