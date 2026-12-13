import type { ReactElement } from "react";

import { LineMap } from "./LineMap";
import { MapBoundary } from "./MapBoundary";
import type { MapOverlay } from "./overlay-context";

/**
 * The shell's one map layer (planning#177, ADR-0030): loaded lazily once, mounted once and kept across routes. It
 * draws the shown screen's overlay on the schematic line map, inside its own error boundary. The default export
 * is the lazy chunk's entry (`src/shell/map/MapLayer.tsx`, the `map-layer` bucket of ADR-0029).
 */
export default function MapLayer({
  overlay,
}: {
  /** The shown route's overlay; none when it set none (the bare line). */
  readonly overlay: MapOverlay | undefined;
}): ReactElement {
  const position = overlay?.position ?? null;
  const trip = overlay?.trip ?? null;
  return (
    <MapBoundary>
      <LineMap
        highlighted={overlay?.highlighted ?? []}
        {...(position === null ? {} : { position })}
        {...(trip === null ? {} : { trip })}
      />
    </MapBoundary>
  );
}
