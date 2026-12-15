import type { Station } from "@metro/core";

/** Riding towards the dataset's last station ("south", the default) or its first ("north"). */
export type Direction = "south" | "north";

export interface LineStop {
  readonly station: Station;
  /** The station's own stop number, counted from the dataset's first station in either direction. */
  readonly stop: number;
  /** One of the line's two ends. */
  readonly terminus: boolean;
}

/**
 * The line's stations in riding order towards one end. Reversing changes the order only: each station keeps its
 * own stop number (handoff `screens/line-north`: the first row is the last stop).
 */
export function lineStops(stations: readonly Station[], direction: Direction): LineStop[] {
  const stops = stations.map((station, index) => ({
    station,
    stop: index + 1,
    terminus: index === 0 || index === stations.length - 1,
  }));
  // `reduceRight`, as FareScreen does: the ES2022 lib has no `toReversed`, and the lint bans the mutating `reverse`.
  return direction === "south"
    ? stops
    : stops.reduceRight<LineStop[]>((list, each) => list.concat(each), []);
}
