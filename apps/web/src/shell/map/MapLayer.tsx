import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";

import { useMaps } from "../../adapters/maps/context";
import type { BaseMap } from "../../adapters/maps/context";
import { LineMap } from "./LineMap";
import type { LineMapProps } from "./LineMap";
import { MapBoundary } from "./MapBoundary";
import type { MapOverlay } from "./overlay-context";
import { shownTheme, useMapTheme } from "./use-map-theme";

/**
 * The line map over the Google base map, when there is one (planning#197). Once the provider offers the base map
 * (the `maps` library is ready) it is made once in `.gmap`, in the shown theme; the schematic stays drawn until
 * Google first reports its tiles loaded, and then the svg becomes the transparent overlay of our marks. A theme change
 * restyles the same map (`setTheme`), never a new one. When Maps becomes unavailable (a refused key, a map that could
 * not be made or shows no tiles) the factory goes away, the map is let go and the schematic is drawn again. A missing map token throws here;
 * its boundary drops the error and draws the schematic alone.
 */
function MapView(props: LineMapProps): ReactElement {
  const { baseMap: factory } = useMaps();
  const theme = useMapTheme();
  const host = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState<BaseMap | null>(null);
  useEffect(() => {
    const element = host.current;
    if (factory === undefined || element === null) return () => {};
    let live = true;
    const made: { map: BaseMap | null } = { map: null };
    made.map = factory(element, shownTheme(), () => {
      if (live) setBase(made.map);
    });
    return () => {
      live = false;
      made.map?.destroy();
      setBase(null);
    };
  }, [factory]);
  useEffect(() => {
    base?.setTheme(theme);
  }, [base, theme]);
  return (
    <LineMap {...props} base={base}>
      {factory === undefined ? null : (
        <div className="gmap" ref={host} data-ready={base === null ? undefined : ""} />
      )}
    </LineMap>
  );
}

/**
 * The shell's one map layer (planning#177, ADR-0030): loaded lazily once, mounted once and kept across routes. It
 * draws the shown screen's overlay on the line map, over the Google base map once that has loaded, inside its own
 * error boundary. The default export is the lazy chunk's entry (`src/shell/map/MapLayer.tsx`, the `map-layer`
 * bucket of ADR-0029).
 */
export default function MapLayer({
  overlay,
  loadsOnInteraction = false,
}: {
  /** The shown route's overlay; none when it set none (the bare line). */
  readonly overlay: MapOverlay | undefined;
  /**
   * Whether an interaction with the map on the shown route asks for Google (ADR-0009 amendment 3). Off unless the
   * route opts in, so a screen that must never load Google (the Fare page) never does through the map.
   */
  readonly loadsOnInteraction?: boolean | undefined;
}): ReactElement {
  const { load } = useMaps();
  // Offline nothing is asked: a later interaction online asks then (AC7).
  const interact = (): void => {
    if (navigator.onLine) load();
  };
  const position = overlay?.position ?? null;
  const trip = overlay?.trip ?? null;
  const marks: LineMapProps = {
    highlighted: overlay?.highlighted ?? [],
    ...(position === null ? {} : { position }),
    ...(trip === null ? {} : { trip }),
  };
  return (
    <MapBoundary>
      <MapBoundary fallback={<LineMap {...marks} />}>
        <MapView {...marks} {...(loadsOnInteraction ? { onInteract: interact } : {})} />
      </MapBoundary>
    </MapBoundary>
  );
}
