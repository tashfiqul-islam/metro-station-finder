import type { Coordinate } from "@metro/core";
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";

import type { BaseMap } from "../../adapters/maps/context";
import type { MapStop, Point } from "./projection";

/** The marks pane at one Google draw: a coordinate in the pane's pixels (null without a projection), the zoom. */
export interface Frame {
  readonly pane: Element | null;
  readonly place: (coordinate: Coordinate) => Point | null;
  readonly zoom: number;
  /** The camera still frames the route: the rider has not moved it. */
  readonly framed: boolean;
}

/**
 * Re-reads the pane, projection and zoom on each Google draw, so the marks follow the camera. A draw is committed at
 * once (`flushSync`), inside Google's own `draw()`, so the marks never lag a zoom or a fit by a frame.
 */
export function useFrame(base: BaseMap | null): Frame | null {
  const [frame, setFrame] = useState<Frame | null>(null);
  useEffect(() => {
    if (base === null) return () => {};
    const read = (): Frame => ({
      pane: base.pane(),
      place: (coordinate) => base.place(coordinate),
      zoom: base.zoom() ?? 0,
      framed: base.framed(),
    });
    const redraw = (): void => setFrame(read());
    redraw();
    return base.subscribe(() => flushSync(redraw));
  }, [base]);
  return base === null ? null : frame;
}

/** The stops placed over the base map, or null while one cannot be placed (the schematic is drawn then). */
export function overStops(frame: Frame, stops: readonly MapStop[]): readonly MapStop[] | null {
  const placed: MapStop[] = [];
  for (const stop of stops) {
    const at = frame.place(stop.coordinate);
    if (at === null) return null;
    placed.push({ ...stop, ...at });
  }
  return placed;
}
