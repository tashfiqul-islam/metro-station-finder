import {
  baselineDataset,
  datasetProvenance,
  findNearestStation,
  geographicDistanceKm,
  walkingSeconds,
} from "@metro/core";
import type { Coordinate, Station, StationId } from "@metro/core";
import { useCallback, useEffect, useState } from "react";
import type { ReactElement } from "react";

import { useMaps } from "../../adapters/maps/context";
import type { PlaceSuggestion } from "../../adapters/maps/context";
import type { TravelMode } from "../../adapters/maps/routes";
import { Icon } from "../../icons/Icon";
import { car } from "../../icons/shapes/car";
import { externalLink } from "../../icons/shapes/external-link";
import { footprints } from "../../icons/shapes/footprints";
import { swap } from "../../icons/shapes/swap";
import { x } from "../../icons/shapes/x";
import { usePace } from "../../preferences/pace";
import { SHEET_KEY } from "../../shell/sheet-key";
import { CardFare } from "../fare/CardFare";
import { pickerCopy } from "../station-picker/copy";
import { FareRangeText } from "../station-picker/FareRangeText";
import { directionsUrl, fareRange, placeEnd, stopLabel } from "../station-picker/station-facts";
import { alsoNearby } from "./also-nearby";
import { copy } from "./copy";
import { formatEstimate, formatIsoDate, formatMinutes } from "./format";
import { useWalkingRoute } from "./walking-route";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/roundel.css";
import "../../styles/components/result.css";
import "../../styles/components/also.css";
import "./directions.css";
import type { RouteView } from "./walking-route";

const { stations, fares } = baselineDataset;

/** What the map shows of the directions view: the station, the route once Google answers and which way it runs. */
export interface ShownRoute {
  readonly station: StationId;
  /** The route as drawn, from its start to its end; null while loading or after a failure. */
  readonly path: readonly Coordinate[] | null;
  readonly drive: boolean;
  /** Its time as the sheet shows it, for the label on the route (planning#372); null with no route. */
  readonly time: string | null;
  /** The route runs from the station to the place or position (planning#371). */
  readonly reversed: boolean;
}

interface LocationResultProps {
  readonly origin: Coordinate;
  /** Whether the result heading takes focus when this mounts (false when a late result lands while typing). */
  readonly focus: boolean;
  /** How the place was chosen: after a tap or click the heading must not inherit the field's ring (METRO-118). */
  readonly source?: "keyboard" | "pointer" | undefined;
  /** The chosen place, where the route ends at first; null for the device position ("Your location", the start). */
  readonly place?: PlaceSuggestion | null | undefined;
  /** The route the map shows, on every change (planning#345, planning#355). */
  readonly onRoute?: ((route: ShownRoute) => void) | undefined;
  /** The place or position field was pressed: the screen shows the search to choose another one. */
  readonly onEdit?: (() => void) | undefined;
  /** Close: the screen goes back to rest and the map shows the whole line again. */
  readonly onClose?: (() => void) | undefined;
  /** While the search is open to change the place, the directions card is not drawn (the sheet stays). */
  readonly editing?: boolean | undefined;
}

/** "12 min" and "850 m" for a route, the walk at the rider's pace; null while it is not known. */
function summaryOf(view: RouteView, mode: TravelMode, pace: ReturnType<typeof usePace>) {
  if (view.phase !== "success") return null;
  const seconds =
    mode === "walk" ? walkingSeconds(view.route.durationSeconds, pace) : view.route.durationSeconds;
  return {
    minutes: formatMinutes(seconds),
    distance: formatEstimate(view.route.distance / 1000),
  };
}

/**
 * The directions view (planning#355, planning#371, planning#372, the Google Maps pattern): a top card with the two ends
 * in route order ("Your location" to the station, or the station to the chosen place): the place or position, pressed to
 * change it, and the station (the nearest, changeable to any), each with the map's mark for a start or an end, a swap
 * and close; and one sheet surface with, in order, the Walk and Car modes with their times, the time and distance, the
 * station, "Open in Google Maps" for the same route, the fare from that station and the other nearby stations to route
 * to instead. The answer and the note under the button keep their height in every state, so a mode change or a swap
 * moves nothing.
 *
 * Routes (ADR-0009): one walking route per (start, station) pair, asked for as this mounts; a car route only once
 * the Car mode is chosen (DRIVING without traffic, Compute Routes Essentials), both cached by the adapter. The walk
 * follows the rider's pace (planning#193) with no new request. A failed route keeps the station and fare with fixed
 * copy. The parent mounts a new one per result, so the heading takes focus once per result.
 */
export function LocationResult({
  origin,
  focus,
  source,
  place = null,
  onRoute,
  onEdit,
  onClose,
  editing = false,
}: LocationResultProps): ReactElement {
  const maps = useMaps();
  const pace = usePace();
  const nearest = findNearestStation(stations, origin);
  const found = nearest.kind === "nearest" ? nearest : null;
  /** The station the rider chose; null is the nearest. */
  const [chosen, setChosen] = useState<StationId | null>(null);
  const [mode, setMode] = useState<TravelMode>("walk");
  /**
   * The route runs from the station to the place or position. A chosen place is where the rider is going, so it starts
   * that way (planning#371); a device position is where they are. Swap turns either round.
   */
  const [reversed, setReversed] = useState(place !== null);
  const station: Station | null =
    stations.find((one) => one.id === chosen) ?? found?.station ?? null;
  const target = station?.coordinate ?? null;
  const [from, to] = reversed ? [target, origin] : [origin, target];
  /** This trip: its station and direction. */
  const trip = `${station?.id ?? ""}:${String(reversed)}`;
  // A car route is requested only while Car is chosen (ADR-0009): on Walk the drive hook has no ends, whatever is
  // cached, so a swap, another station or a failed car route never sends one.
  const driving = mode === "drive";
  const walk = useWalkingRoute(maps, from, to, "walk");
  const drive = useWalkingRoute(maps, driving ? from : null, driving ? to : null, "drive");
  /** The last car time and its trip: it stays on the Car button after going back to Walk on the same trip. */
  const [carTime, setCarTime] = useState<{
    readonly trip: string;
    readonly minutes: string;
  } | null>(null);
  const carNow = driving ? (summaryOf(drive, "drive", pace)?.minutes ?? null) : null;
  if (carNow !== null && (carTime?.trip !== trip || carTime.minutes !== carNow)) {
    setCarTime({ trip, minutes: carNow });
  }
  const route = mode === "walk" ? walk : drive;
  const path = route.phase === "success" ? route.route.path : null;
  const summary = summaryOf(route, mode, pace);
  const time = summary?.minutes ?? null;
  const stationId = station?.id ?? null;
  useEffect(() => {
    if (stationId !== null)
      onRoute?.({ station: stationId, path, drive: mode === "drive", time, reversed });
  }, [onRoute, stationId, path, mode, time, reversed]);
  /** Stable, so focus moves when the heading mounts and not on every render. */
  const focusHeading = useCallback(
    (node: HTMLElement | null): void => {
      if (node === null || !focus) return;
      node.focus(source === undefined ? undefined : { focusVisible: source === "keyboard" });
    },
    [focus, source],
  );

  if (found === null || station === null) {
    return (
      <section aria-labelledby="res-name" {...SHEET_KEY}>
        <h2 className="result__name" id="res-name" tabIndex={-1} ref={focusHeading}>
          {copy.resultHeading}
        </h2>
        <p className="footnote">{copy.empty}</p>
      </section>
    );
  }

  const position = stations.indexOf(station) + 1;
  const range = fareRange(fares, stations, station);
  const others = alsoNearby(stations, origin, station.id);
  const isNearest = station.id === found.station.id;
  const times: Record<TravelMode, string | null> = {
    walk: summaryOf(walk, "walk", pace)?.minutes ?? null,
    drive: carNow ?? (carTime?.trip === trip ? carTime.minutes : null),
  };
  const choose = (next: TravelMode): void => {
    setMode(next);
  };
  /** Another station from the sheet: it becomes the route's station and its name takes focus. */
  const routeTo = (id: StationId): void => {
    setChosen(id);
    // After the commit, so the heading already names the new station.
    requestAnimationFrame(() => document.getElementById("res-name")?.focus());
  };

  /** Our end of the Google Maps link; null for the device position, which never enters it (ADR-0009). */
  const end = place === null ? null : placeEnd(place);
  const startText = place?.name ?? copy.yourLocation;
  const startField = (
    <button
      type="button"
      className="dir-field"
      onClick={onEdit}
      // The visible name is part of it (WCAG 2.5.3): "From: Your location, change the start".
      aria-label={`${reversed ? copy.to : copy.from}: ${startText}${reversed ? copy.changeEnd : copy.changeStart}`}
    >
      <span
        className={`dir-field__mark dir-field__mark--${place === null ? "me" : reversed ? "end" : "start"}`}
        aria-hidden="true"
      />
      <span className="dir-field__text">{startText}</span>
    </button>
  );
  const stationField = (
    <label className="dir-field dir-field--select">
      <span
        className={`dir-field__mark dir-field__mark--${reversed ? "start" : "end"}`}
        aria-hidden="true"
      />
      <span className="visually-hidden">{reversed ? copy.from : copy.to}</span>
      <select
        className="dir-field__text"
        value={station.id}
        onChange={(event) => {
          const { value } = event.currentTarget;
          setChosen(stations.find((one) => one.id === value)?.id ?? null);
        }}
      >
        {stations.map((one) => (
          <option key={one.id} value={one.id}>
            {one.id === found.station.id ? copy.nearestOption(one.name) : one.name}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <>
      {editing ? null : (
        <section className="top-card dir-card" aria-label={copy.directions}>
          <div className="dir-card__ends">
            {reversed ? stationField : startField}
            {reversed ? startField : stationField}
          </div>
          <div className="dir-card__side">
            <button
              type="button"
              className="dir-card__btn"
              aria-label={copy.close}
              onClick={onClose}
            >
              <Icon icon={x} size={20} />
            </button>
            <button
              type="button"
              className="dir-card__btn"
              aria-label={copy.swap}
              data-turned={reversed || undefined}
              onClick={() => setReversed((now) => !now)}
            >
              <Icon icon={swap} size={20} />
            </button>
          </div>
        </section>
      )}
      {/* planning#352: a peeking sheet scrolls the whole result to its top edge: the modes, the time, the station, the
        whole Google Maps button and the walking warning show, nothing cut. */}
      <article className="result dir-sheet" aria-labelledby="res-name" {...SHEET_KEY}>
        {/* Two toggle buttons, one per mode: both are Tab stops, and the pressed one is the shown route. */}
        <fieldset className="dir-modes">
          <legend className="visually-hidden">{copy.travelMode}</legend>
          {(["walk", "drive"] as const).map((one) => {
            const name = one === "walk" ? copy.walkMode : copy.driveMode;
            return (
              <button
                type="button"
                className="dir-mode"
                key={one}
                aria-pressed={mode === one}
                onClick={() => choose(one)}
              >
                <Icon icon={one === "walk" ? footprints : car} size={20} />
                {times[one] === null ? (
                  <span>{name}</span>
                ) : (
                  <span>
                    <span className="visually-hidden">{name} </span>
                    {times[one]}
                  </span>
                )}
              </button>
            );
          })}
        </fieldset>
        <p className="dir-summary">
          <output>
            {route.phase === "loading" && (mode === "walk" ? copy.routeLoading : copy.driveLoading)}
            {summary !== null && (
              <>
                <span className="dir-summary__time">{summary.minutes}</span>
                <span className="visually-hidden">
                  {" "}
                  {mode === "walk" ? copy.walkVerb : copy.driveVerb},
                </span>{" "}
                <span className="dir-summary__meta">{copy.about(summary.distance)}</span>
              </>
            )}
          </output>
          {route.phase === "failure" && (
            <span className="ns-alert-inline" role="alert">
              {mode === "walk" ? copy.routeUnavailable : copy.driveUnavailable}
            </span>
          )}
        </p>
        <div className="dir-station">
          <span className="roundel" data-stop={position} aria-hidden="true">
            {stopLabel(position)}
          </span>
          <div className="dir-station__text">
            <h2 className="dir-station__name" id="res-name" tabIndex={-1} ref={focusHeading}>
              {station.name}
            </h2>
            {/* planning#359: the operator's Bangla name under the English one. */}
            <p className="metric__about">
              {station.bn === undefined ? null : (
                <>
                  <span className="station-bn station-bn--inline" lang="bn">
                    {station.bn}
                  </span>
                  {" · "}
                </>
              )}
              {pickerCopy.stop(position, stations.length)}
              {isNearest ? ` · ${copy.nearest}` : null}
            </p>
          </div>
        </div>
        <a
          className="btn btn--primary dir-open"
          href={
            reversed
              ? directionsUrl(station.maps, end, mode)
              : directionsUrl(end, station.maps, mode)
          }
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon icon={externalLink} size={18} />
          {copy.openInMaps}
          <span className="visually-hidden">{pickerCopy.newTab}</span>
        </a>
        {/* planning#354: a status, so the warning is announced with the route it qualifies. */}
        <output className="dir-note">
          {summary !== null && (mode === "walk" ? copy.walkWarning : copy.driveNote)}
          {/* With no route distance to show, how far the station is as the crow flies. */}
          {route.phase === "failure" &&
            copy.straightLine(formatEstimate(geographicDistanceKm(origin, station.coordinate)))}
        </output>
        {range === null ? null : (
          <div className="dir-fare">
            <div className="result__fare">
              <span>{pickerCopy.fareLabel}</span>
              <span className="result__fare-value">
                <FareRangeText range={range} />
              </span>
            </div>
            <CardFare range={range} />
            <p className="footnote">
              {copy.faresAsOf(
                formatIsoDate(datasetProvenance.fares.noticeDate),
                formatIsoDate(datasetProvenance.fares.officialTableRetrieved),
              )}
            </p>
          </div>
        )}
      </article>
      <section className="also dir-also" aria-labelledby="also-t">
        <h3 className="dir-also__title" id="also-t">
          {copy.alsoNearby}
        </h3>
        <ul>
          {others.map(({ station: other, km }) => {
            const stop = stations.indexOf(other) + 1;
            return (
              <li key={other.id}>
                <button type="button" className="dir-alt" onClick={() => routeTo(other.id)}>
                  <span className="roundel roundel--sm" data-stop={stop} aria-hidden="true">
                    {stopLabel(stop)}
                  </span>
                  <span className="also__name">
                    <span className="visually-hidden">{copy.routeTo} </span>
                    {other.name}
                  </span>
                  <span className="also__meta">{copy.about(formatEstimate(km))}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
