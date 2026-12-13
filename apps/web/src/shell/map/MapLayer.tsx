import type { ReactElement } from "react";

import { LineMap } from "./LineMap";
import { MapBoundary } from "./MapBoundary";
import type { MapOverlay } from "./overlay";

/**
 * The shell's one map layer (planning#177, ADR-0030): loaded lazily once, mounted once and kept across routes. It
 * draws the shown screen's overlay on the schematic line map, inside its own error boundary. The default export
 * is the lazy chunk's entry (`src/shell/map/MapLayer.tsx`, the `map-layer` bucket of ADR-0029).
 */
export default function MapLayer({ overlay }: { readonly overlay: MapOverlay }): ReactElement {
  const { highlighted, position, trip } = overlay;
  return (
    <MapBoundary>
      <LineMap
        highlighted={highlighted}
        {...(position === null ? {} : { position })}
        {...(trip === null ? {} : { trip })}
      />
    </MapBoundary>
  );
}
