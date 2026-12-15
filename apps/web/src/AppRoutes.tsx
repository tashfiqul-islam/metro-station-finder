import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import type { ComponentType } from "react";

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
import type { Entry, Overlays, RouteProps } from "./route-screens";
import type { Kept, RouteTable, routes, toEntry } from "./routes";
import { AppShell } from "./shell/AppShell";
import { PaletteLauncher } from "./shell/palette/PaletteLauncher";

interface AppRoutesProps {
  /** The route table; the app's own by default, loaded lazily. A test passes its own. */
  readonly routes?: RouteTable;
}

/** What the lazy route table module gives `AppRoutes`: the app's table and how a screen is drawn. */
interface TableModule {
  readonly Kept: typeof Kept;
  readonly routes: typeof routes;
  readonly toEntry: typeof toEntry;
}

/** The route table module, or null when its chunk could not be fetched. */
let appTable: Promise<TableModule | null> | null = null;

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
 * Called once by `main.tsx` at module evaluation: starts the route table import and, as soon as the table is in, the
 * import of the screen at the current path, before React renders the route. Both are the same module promises the
 * lazy boundaries use later, so nothing loads twice. A failed screen import is reported by its own boundary when it
 * renders, so this early start only drops the rejection.
 */
export function startRouteTable(): void {
  void loadRouteTable().then(async (table) =>
    table === null
      ? null
      : matchRoute(table.routes, window.location.pathname)
          .load()
          .catch(() => null),
  );
}

/** Drawn only when the route table chunk could not be fetched: the fixed failure region of a lazy feature (ADR-0020). */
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

/** The section nav, a deferred shell part (ADR-0029): loaded after first paint, silent while it loads. */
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
 * the route, and a polite status announces it after each navigation. Every route gets its own lazy boundary from
 * its loader, so a failure or a render error is handled as in `lazy-feature.tsx`. One Maps provider sits above
 * every screen and one map layer fills the shell's map slot, mounted once and kept across routes; it draws the
 * overlay of the shown route only (planning#177, ADR-0030). Until the route table module has loaded (planning#207)
 * the shell is drawn with a silent pending box, and with room for the section nav: the app's table has
 * several tabs. A given table (a test's) still waits for that module, which draws its screens.
 */
export function AppRoutes({ routes: given }: AppRoutesProps) {
  /** The route table module once loaded, `failed` when its chunk could not be fetched. */
  const [table, setTable] = useState<TableModule | "failed" | null>(null);
  /**
   * The first route's screen once its import has settled (planning#244); `Screen` is null when it failed. `Kept`
   * draws a loaded one without its lazy boundary: a lazy boundary always suspends on its first render, and React 19
   * holds the reveal that follows up to 300 ms after any fallback was shown, although the chunk is already in. A
   * failed import is reported by the screen's lazy boundary when it renders.
   */
  const [first, setFirst] = useState<{
    readonly path: string;
    readonly Screen: ComponentType<RouteProps> | null;
  } | null>(null);
  const module = table === "failed" ? null : table;
  const routes = given ?? module?.routes ?? null;
  // No Suspense boundary for the table: React holds a revealed boundary back for a moment, and the first screen's
  // import would wait for it (planning#207). The module goes into state as soon as its import settles. The first
  // route's screen is then loaded, so `Kept` draws it without its lazy boundary (planning#244).
  useEffect(() => {
    let live = true;
    const start = async () => {
      const loaded = await loadRouteTable();
      if (live) setTable(loaded ?? "failed");
      if (loaded === null) return;
      const route = matchRoute(given ?? loaded.routes, window.location.pathname);
      const Screen = await route.load().then(
        (screen) => screen.default,
        () => null,
      );
      if (live) setFirst({ path: route.path, Screen });
    };
    void start();
    return () => {
      live = false;
    };
  }, [given]);
  const tabs = useMemo(
    () => (routes ?? []).flatMap(({ path, nav }) => (nav === undefined ? [] : [{ path, nav }])),
    [routes],
  );
  const entries = useMemo(
    (): readonly Entry[] | null =>
      module === null || routes === null ? null : routes.map(module.toEntry),
    [module, routes],
  );
  const pathname = usePathname();
  const search = useSearch();
  const navigations = useNavigations();
  const route = routes === null ? null : matchRoute(routes, pathname);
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
        actions={
          // The palette's actions show their tab's icon, from the route table (planning#195).
          <PaletteLauncher tabs={tabs} />
        }
        map={
          <MapLayer
            overlay={shownPath === undefined ? undefined : overlays[shownPath]}
            loadsOnInteraction={route?.mapLoadsGoogle}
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
        {module === null || entries === null ? (
          table === "failed" ? (
            <TableFailed />
          ) : (
            // Silent: the screen's pending status that follows is the first load's one announcement.
            <Pending quiet />
          )
        ) : first === null && navigations === 0 ? (
          // planning#244: the first screen waits here, outside a Suspense boundary, until its import settles, so it
          // is drawn in this render's commit and not in a held reveal. The first load's one announcement, as the
          // screen's own pending status would be.
          <Pending />
        ) : (
          entries.map((entry) => {
            const kept = visited.get(entry.path);
            // A route not visited yet renders nothing, so its chunk is not fetched.
            return kept === undefined ? null : (
              <module.Kept
                key={entry.path}
                entry={entry}
                loaded={first?.path === entry.path ? first.Screen : null}
                search={kept}
                shown={entry.path === shownPath}
                setOverlays={setOverlays}
              />
            );
          })
        )}
      </AppShell>
    </MapsProvider>
  );
}
