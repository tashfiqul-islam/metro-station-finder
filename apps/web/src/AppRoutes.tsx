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

// The trigger-hiding rules stay in the entry while the launcher is lazy (planning#195, planning#307).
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
/** The route table once it and the first screen are in (`startRouteTable`): the first render draws with both (planning#244). */
let startedTable: TableModule | null = null;
/**
 * The first screen's import, started by `startRouteTable`; the app's own `AppRoutes` draws from it. Module state, shared by
 * every mount on the page (one in the app; per test file under Vitest, see planning#244).
 */
const firstScreens = settledCache<RouteProps>();

/** The first state of every mount: no route visited, no overlay. Read-only, so one shared value serves every mount. */
const NONE_VISITED: ReadonlyMap<string, string> = new Map();
const NO_OVERLAYS: Readonly<Overlays> = {};

/**
 * The app's own route table is a lazy chunk (planning#207): its titles, tabs, icons and screen loaders, with Vite's
 * preload list for each screen, and the code that draws a screen (`route-screens.tsx`) stay out of the entry, so a
 * new screen does not grow the first visit. The built HTML
 * preloads the chunk (`scripts/build/route-table-preload.ts`) and `main.tsx` starts this import at module
 * evaluation, so it overlaps the entry's own work instead of following the first render. One import per page; a
 * failed one is null, never a rejection nobody handles.
 */
export function loadRouteTable(): Promise<TableModule | null> {
  appTable ??= import("./routes").then(
    (table) => table,
    () => null,
  );
  return appTable;
}

/**
 * Called once by `main.tsx` at module evaluation (and by the build's prerender of each route): starts the route table import
 * and, as soon as the table is in, the import of the screen at the current path, before React renders the route. Both
 * are the same module promises the lazy boundaries use later, so nothing loads twice. Settles with the screen, or null
 * when the table or the screen could not be loaded; a failed screen is reported by its own boundary when it renders.
 */
export async function startRouteTable(): Promise<unknown> {
  const table = await loadRouteTable();
  const screen =
    table && (await firstScreens.load(matchRoute(table.routes, location.pathname).load));
  if (screen) startedTable = table;
  return screen;
}

/** Drawn only when the route table chunk could not be fetched: the fixed failure region of a lazy feature (ADR-0022). */
const TableFailed = lazyFeature<Readonly<Record<string, never>>>(
  async () => Promise.reject(new Error("route table")),
  undefined,
  // Silent while its rejection settles: the failure region is the one thing announced.
  <Pending quiet />,
);

/**
 * The shell's one map layer (planning#177, ADR-0030): its own lazy chunk, loaded once, silent while it loads (the
 * screen announces the page's one status), with the fixed failure region when its chunk cannot be fetched.
 */
const MapLayer = lazyFeature(() => import("./shell/map/MapLayer"), undefined, null);

/** Draws nothing: what the palette launcher becomes when its chunk cannot be loaded. */
const NoLauncher = (): null => null;

/**
 * The command palette's launcher (the Ctrl+K / Cmd+K handler, which lazily loads the trigger and the dialog) is a chunk
 * of the palette bucket (planning#307): the shell mounts it only once the page is hydrated, so the entry need not carry
 * it. Silent while it loads, and a launcher that cannot load draws nothing, like the offline chip: never a failure
 * region in the header.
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

/** The section nav, a deferred shell part (ADR-0035): loaded after first paint, silent while it loads. */
const SectionNav = lazyFeature(
  async () => ({ default: (await import("./shell/SectionNav")).SectionNav }),
  undefined,
  null,
);

/**
 * Wiring only (METRO-159, METRO-169, ADR-0028): the shell and every screen visited so far. The current one is
 * visible; the others stay mounted under a hidden `Activity`, so they keep their state (typed text, a result)
 * while their effects, and so their subscriptions, are gone. Each keeps the query string it
 * was last shown with. A query the route refuses is dropped from the URL in place. The document title follows
 * the route, and a polite status announces it after each navigation. A screen is drawn once its import has settled
 * (planning#259); a failed one through its own lazy boundary, so a failure or a render error is handled as in
 * `lazy-feature.tsx`. One Maps provider sits above
 * every screen and one map layer fills the shell's map slot, mounted once and kept across routes; it draws the
 * overlay of the shown route only (planning#177, ADR-0030). Until the route table module has loaded (planning#207)
 * the shell is drawn with a silent pending box, and with room for the section nav: the app's table has
 * several tabs. A given table (a test's) still waits for that module, which draws its screens.
 */
export function AppRoutes({ routes: given }: AppRoutesProps) {
  /** The route table module once loaded, `failed` when its chunk could not be fetched. */
  // A table and first screen already in (a prerendered route page, hydrated or drawn afresh, planning#244, planning#300)
  // draw in the first render.
  const [table, setTable] = useState<TableModule | "failed" | null>(startedTable);
  /** This page's screen imports, each kept once settled, so `Kept` draws one without its lazy boundary (planning#259). */
  const [screens] = useState(() => (given ? settledCache<RouteProps>() : firstScreens));
  const module = table === "failed" ? null : table;
  const routes = given ?? module?.routes ?? null;
  // No Suspense boundary for the table: React holds a revealed boundary back for a moment, and the first screen's
  // import would wait for it (planning#207). The module goes into state as soon as its import settles. The first
  // route's screen import starts in the same chain: one already in settles before the table's commit, so `Kept` draws
  // it in that commit, without a pending state (planning#244, planning#259).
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
  // A layout effect, so a screen's own passive effect can name its page after it (Station detail, planning#300).
  useLayoutEffect(() => {
    if (title !== undefined) document.title = shellCopy.documentTitle(title);
  }, [title]);
  // A refused query never stays in the address bar or in history; the URL becomes the route's own path.
  const shownPath = route?.path;
  // A layout effect, in the commit's own task: a passive one can wait for a later task, and a Back landing first
  // would have it replace the entry Back landed on (planning#280).
  useLayoutEffect(() => {
    if (!accepted && shownPath !== undefined) navigate(shownPath, { replace: true });
  }, [accepted, shownPath]);

  return (
    <MapsProvider loadOnOpen={route?.mapLoadsGoogle === true}>
      {/* An overlay belongs to the route that set it; another route never shows it. */}
      {/* The nav is drawn once two routes are tabs (planning#160); with one there is nothing to switch to. The
        shell's geometry follows whether a nav is wanted, not whether its chunk has loaded, so the sheet never
        jumps. */}
      <AppShell
        layout={route?.layout}
        actions={
          // The palette's actions show their tab's icon, from the route table (planning#195).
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
