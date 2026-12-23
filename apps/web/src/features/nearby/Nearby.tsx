import type { Coordinate, Station } from "@metro/core";
import { useCallback, useMemo, useState } from "react";
import type { ReactElement } from "react";

import { useSheet } from "../../shell/AppShell";
import { useMapOverlay } from "../../shell/map/overlay";
import { NearestStation } from "../nearest-station/NearestStation";
import type { LocationOutcome } from "../nearest-station/NearestStation";
import { PickedStation } from "../station-picker/PickedStation";
import { useShowOnMap } from "../station-picker/show-on-map";

import "../../styles/tokens-parts.css";
import "./nearby-screen.css";

/** No walking route yet (loading or failed): the walk's two ends are still marked and framed. */
const NO_PATH: readonly Coordinate[] = [];

/**
 * The one current result of the screen (METRO-113): a station the user picked by name, or the nearest station
 * to a location. A new pick replaces a location result and a new location result replaces a pick; the map
 * highlight, the user pin, focus and the sheet snap all follow this one value.
 */
type Current =
  | { readonly kind: "pick"; readonly station: Station }
  | { readonly kind: "location"; readonly outcome: LocationOutcome };

/**
 * The Nearby screen (METRO-112, METRO-113, METRO-163): one lazy boundary loads the page and the search field
 * together (ADR-0022), so the entry carries one loader instead of one per part. The shell's map shows the current
 * result as plain data (`useMapOverlay`, planning#177). Order: the one search field (stations and places), Use my
 * location, then the one current result.
 */
export default function Nearby(): ReactElement {
  const { setSnap } = useSheet();
  const [current, setCurrent] = useState<Current | null>(null);
  const [picks, setPicks] = useState(0);
  /** How the last station pick was made: a click on an option keeps the field's ring off the result heading. */
  const [source, setSource] = useState<"keyboard" | "pointer">("keyboard");
  const showOnMap = useShowOnMap();
  /** The current location result's walking route, for the map; reset with each new result. */
  const [path, setPath] = useState<readonly Coordinate[] | null>(null);

  const highlightedId =
    current?.kind === "pick" ? current.station.id : (current?.outcome.stationId ?? null);
  const position = current?.kind === "location" ? current.outcome.position : null;
  const origin = current?.kind === "location" ? current.outcome.origin : null;

  useMapOverlay(
    useMemo(
      () => ({
        highlighted: highlightedId === null ? [] : [highlightedId],
        position,
        trip: null,
        walk: origin === null ? null : { origin, path: path ?? NO_PATH },
      }),
      [highlightedId, position, origin, path],
    ),
  );

  const onLocation = useCallback((outcome: LocationOutcome | null): void => {
    // A rough fix or a device fix outside the Dhaka area (null) clears a location result and never a pick: the user
    // asked for nothing new. A place outside the area is an outcome with no station, so it replaces a pick.
    setPath(null);
    setCurrent((now) => {
      if (outcome !== null) return { kind: "location", outcome };
      return now?.kind === "location" ? null : now;
    });
  }, []);
  const settle = useCallback((): void => setSnap("half"), [setSnap]);
  const pickStation = useCallback(
    (station: Station, how: "keyboard" | "pointer"): void => {
      setSource(how);
      setPicks((count) => count + 1);
      setCurrent({ kind: "pick", station });
      setSnap("half");
    },
    [setSnap],
  );
  const engageSearch = useCallback((): void => setSnap("full"), [setSnap]);
  const clear = useCallback((): void => {
    setPath(null);
    setCurrent(null);
  }, []);

  return (
    <NearestStation
      suppressed={current?.kind === "pick"}
      pickSeq={picks}
      onLocation={onLocation}
      onPath={setPath}
      onSettle={settle}
      onSearchEngage={engageSearch}
      onPickStation={pickStation}
      onClear={clear}
      after={
        <PickedStation
          station={current?.kind === "pick" ? current.station : null}
          picks={picks}
          source={source}
          onShowOnMap={showOnMap}
        />
      }
    />
  );
}
