import { stationId } from "@metro/core";
import type { Station } from "@metro/core";

/** A made-up station at a placeholder coordinate, never a real place. */
export function syntheticStation(id: string, name = id): Station {
  return {
    id: stationId(id),
    name,
    bn: "নমুনা",
    coordinate: { lat: 0, lng: 0 },
    aliases: [],
    maps: { name: "Synthetic", placeId: "synthetic" },
  };
}
