import { Activity, useEffect, useRef } from "react";
import type { ComponentType, Dispatch, ReactNode, SetStateAction } from "react";

import { Pending, lazyFeature } from "./lazy-feature";
import type { FeatureLoader } from "./lazy-feature";
import { useNavigations } from "./navigation";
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

export interface Entry {
  readonly path: string;
  /** The route's lazy boundary: one chunk, loaded when the route first shows. */
  readonly Screen: ComponentType<RouteProps>;
}

/** Each visited route's map overlay, by path. */
export type Overlays = Readonly<Partial<Record<string, MapOverlay>>>;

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
 * not announced: one navigation, one announcement (planning#160). The first load has no route status, so there the
 * pending status speaks; the route table's pending box before it is silent (planning#207), so it speaks once.
 */
function RoutePending(): ReactNode {
  return <Pending quiet={useNavigations() > 0} />;
}

/** A route with its lazy boundary. */
export const toEntry = (route: ScreenRoute): Entry => ({
  path: route.path,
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
export function Kept({
  entry: { path, Screen },
  search,
  shown,
  setOverlays,
}: KeptProps): ReactNode {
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
