import { baselineDataset } from "@metro/core";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { useMaps } from "../../adapters/maps/context";
import type { BaseMap } from "../../adapters/maps/context";
import { leanConnection } from "../../adapters/maps/lean";
import { useOnline } from "../../online";
import { mapCopy } from "./copy";
import { LineMap } from "./LineMap";
import type { LineMapProps } from "./LineMap";
import { MapBoundary } from "./MapBoundary";
import type { MapOverlay } from "./overlay-context";
import { shownTheme, useMapTheme } from "./use-map-theme";

/** The line the base map fits, passed to the Maps adapter, which holds no station data (planning#265). */
const LINE = baselineDataset.stations.map((station) => station.coordinate);

/** Whether a box has an area: the base map shows only then (planning#241). */
const hasSize = ({ width, height }: { readonly width: number; readonly height: number }): boolean =>
  width > 0 && height > 0;

/**
 * The line map over the Google base map, when there is one (planning#197). Once the provider offers the base map
 * (the `maps` library is ready) it is made once in `.gmap`, in the shown theme; the schematic stays drawn until
 * Google first reports its tiles loaded, and then the svg becomes the transparent overlay of our marks. A theme change
 * restyles the same map (`setTheme`), never a new one. When Maps becomes unavailable (a refused key, a map that could
 * not be made) the factory goes away, the map is let go and the schematic is drawn again. A missing map token throws
 * here; its boundary drops the error and draws the schematic alone.
 *
 * planning#241: the base map shows only while `.gmap` has a size (a short viewport, a landscape phone or an open
 * keyboard can leave none above the sheet), so the schematic is never swapped for an empty area. A map that never
 * shows its tiles is dropped alone: place search and routes keep working.
 */
function MapView({
  offer,
  ...props
}: LineMapProps & {
  /** Shows the "Show Google map" button, which asks for Google (planning#353: Data Saver or a 2G connection). */
  readonly offer?: (() => void) | undefined;
}): ReactElement {
  const { baseMap: factory } = useMaps();
  const theme = useMapTheme();
  // State, not a ref: the map and its size follow `.gmap` as it mounts and as it is dropped.
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [base, setBase] = useState<BaseMap | null>(null);
  const [failed, setFailed] = useState(false);
  const [sized, setSized] = useState(false);
  useEffect(() => {
    if (factory === undefined || element === null) return () => {};
    let live = true;
    const made: { map: BaseMap | null } = { map: null };
    made.map = factory(
      element,
      shownTheme(),
      () => {
        if (!live) return;
        // The size now, from layout: an observer reports only in a rendering update (HTML "update the rendering").
        // Inferred cause of planning#291: hosted WebKit made none for about 6.5 s (run 49647481701: no screencast
        // frame between 13349 and 19895 ms), so the base map stayed hidden though it had a size.
        setSized(hasSize(element.getBoundingClientRect()));
        setBase(made.map);
      },
      () => {
        made.map?.destroy();
        if (live) setFailed(true);
      },
      LINE,
    );
    return () => {
      live = false;
      made.map?.destroy();
      setBase(null);
    };
  }, [factory, element]);
  useEffect(() => {
    if (element === null) return () => {};
    const observer = new ResizeObserver((entries) => {
      for (const { contentRect } of entries) setSized(hasSize(contentRect));
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      setSized(false);
    };
  }, [element]);
  useEffect(() => {
    base?.setTheme(theme);
  }, [base, theme]);
  return (
    <LineMap {...props} base={sized ? base : null}>
      {offer === undefined ? null : (
        <button type="button" className="map-load" onClick={offer}>
          {mapCopy.showGoogleMap}
        </button>
      )}
      {factory === undefined || failed ? null : (
        <div className="gmap" ref={setElement} data-ready={base === null ? undefined : ""} />
      )}
    </LineMap>
  );
}

/**
 * The shell's one map layer (planning#177, ADR-0030): loaded lazily once, mounted once and kept across routes. It
 * draws the shown screen's overlay on the line map, over the Google base map once that has loaded, inside its own
 * error boundary. The default export is the lazy chunk's entry (`src/shell/map/MapLayer.tsx`).
 */
export default function MapLayer({
  overlay,
  loadsGoogle = false,
}: {
  /** The shown route's overlay; none when it set none (the bare line). */
  readonly overlay: MapOverlay | undefined;
  /**
   * Whether the shown route loads Google (ADR-0009, owner decision 2026-12-23, planning#353): the provider asks when
   * the app opens on it, and an interaction with the map asks too. Off unless the route opts in, so a screen that must
   * never load Google (the Fare page) never does through the map.
   */
  readonly loadsGoogle?: boolean | undefined;
}): ReactElement {
  const { load, status } = useMaps();
  // Read once: a lazy chunk, never in the prerendered page, so no hydration mismatch.
  const [lean] = useState(() => leanConnection());
  // Offline the button would do nothing, so it is not offered (planning#353).
  const online = useOnline();
  // Offline nothing is asked: a later interaction online asks then (planning#197 AC7).
  const interact = (): void => {
    if (navigator.onLine) load();
  };
  // planning#353: the map loads when the app opens (`MapsProvider`'s `loadOnOpen`); on Data Saver or a 2G connection
  // it waits for the visitor instead: the schematic and a "Show Google map" button.
  const position = overlay?.position ?? null;
  const trip = overlay?.trip ?? null;
  const walk = overlay?.walk ?? null;
  const marks: LineMapProps = {
    highlighted: overlay?.highlighted ?? [],
    ...(position === null ? {} : { position }),
    ...(trip === null ? {} : { trip }),
    ...(walk === null
      ? {}
      : {
          origin: walk.origin,
          walk: walk.path,
          time: walk.time ?? null,
          reversed: walk.reversed ?? false,
          ...(walk.drive === true ? { drive: true } : {}),
        }),
  };
  return (
    <MapBoundary>
      <MapBoundary fallback={<LineMap {...marks} />}>
        <MapView
          {...marks}
          {...(loadsGoogle ? { onInteract: interact } : {})}
          {...(loadsGoogle && lean && online && status === "idle" ? { offer: interact } : {})}
        />
      </MapBoundary>
    </MapBoundary>
  );
}
