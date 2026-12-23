import {
  baselineDataset,
  datasetProvenance,
  findNearestStation,
  walkingSeconds,
} from "@metro/core";
import type { Coordinate } from "@metro/core";
import { useCallback, useEffect } from "react";
import type { ReactElement } from "react";

import { useMaps } from "../../adapters/maps/context";
import { Icon } from "../../icons/Icon";
import { externalLink } from "../../icons/shapes/external-link";
import { navigation } from "../../icons/shapes/navigation";
import { usePace } from "../../preferences/pace";
import { CardFare } from "../fare/CardFare";
import { pickerCopy } from "../station-picker/copy";
import { FareRangeText } from "../station-picker/FareRangeText";
import { directionsUrl, fareRange, stopLabel } from "../station-picker/station-facts";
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

const { stations, fares } = baselineDataset;

interface LocationResultProps {
  readonly origin: Coordinate;
  /** Whether the result heading takes focus when this mounts (false when a late result lands while typing). */
  readonly focus: boolean;
  /** The walking route's path once Google answers, for the map (planning#345); null while loading or after a failure. */
  readonly onPath?: ((path: readonly Coordinate[] | null) => void) | undefined;
}

/**
 * The one location result (METRO-113, METRO-114): the nearest station to the origin, the straight-line distance as
 * a labelled estimate, the fare range with the footnote built from `datasetProvenance.fares`, the Directions link
 * (the station's own coordinate only, no origin, ADR-0009) and the two next-nearest stations. The walking route is
 * requested once, here, for this result: the parent mounts this only for a good device fix or a chosen place, never
 * for a rough position or a picked station. If the route fails the result stays with a fixed message. The parent
 * mounts a new one per result, so the heading takes focus once per result. The walking time follows the rider's
 * pace (planning#193): a change re-renders it in place and asks for no new route.
 */
export function LocationResult({ origin, focus, onPath }: LocationResultProps): ReactElement {
  const maps = useMaps();
  const nearest = findNearestStation(stations, origin);
  const found = nearest.kind === "nearest" ? nearest : null;
  const route = useWalkingRoute(maps, origin, found?.station ?? null);
  const path = route.phase === "success" ? route.route.path : null;
  useEffect(() => onPath?.(path), [onPath, path]);
  const pace = usePace();
  /** Stable, so focus moves when the heading mounts and not on every render. */
  const focusHeading = useCallback(
    (node: HTMLElement | null): void => {
      if (node !== null && focus) node.focus();
    },
    [focus],
  );

  if (found === null) {
    return (
      <section aria-labelledby="res-name" data-sheet-key>
        <h2 className="result__name" id="res-name" tabIndex={-1} ref={focusHeading}>
          {copy.resultHeading}
        </h2>
        <p className="footnote">{copy.empty}</p>
      </section>
    );
  }

  const { station, distance } = found;
  const position = stations.indexOf(station) + 1;
  const range = fareRange(fares, stations, station);
  const others = alsoNearby(stations, origin, station.id);
  return (
    <>
      <article className="result" aria-labelledby="res-name">
        <div className="result__main">
          <div className="result__head">
            {/* planning#352: a peeking sheet scrolls this to its top edge, so the station and the walk show. */}
            <div className="result__titles" data-sheet-key>
              <p className="eyebrow">{copy.resultHeading}</p>
              <h2 className="result__name" id="res-name" tabIndex={-1} ref={focusHeading}>
                {station.name}
              </h2>
              <p className="metric__about">{pickerCopy.stop(position, stations.length)}</p>
            </div>
            <span className="roundel roundel--lg" data-stop={position} aria-hidden="true">
              {stopLabel(position)}
            </span>
          </div>
          {/* planning#354: the walk and its warning come before the straight-line distance, so a peeking sheet shows both. */}
          <p className="result__walk">
            <span className="metric__about">{copy.walking}: </span>
            <output>
              {route.phase === "loading" && copy.routeLoading}
              {route.phase === "success" && (
                <>
                  {copy.walkEstimate(
                    formatEstimate(route.route.distance / 1000),
                    formatMinutes(walkingSeconds(route.route.durationSeconds, pace)),
                  )}
                  {/* planning#354: inside the output, so the warning is announced with the route it qualifies. */}
                  <span className="result__walk-note"> {copy.walkWarning}</span>
                </>
              )}
            </output>
            {route.phase === "failure" && (
              <span className="ns-alert-inline" role="alert">
                {copy.routeUnavailable}
              </span>
            )}
          </p>
          <div className="result__metrics">
            <div className="metric">
              <span className="metric__about">{copy.distanceAbout}</span>
              <span className="metric__value">
                <span className="metric__unit">{formatEstimate(distance)}</span>
              </span>
              <span className="metric__label">{copy.distanceLabel}</span>
            </div>
          </div>
          {range === null ? null : (
            <>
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
            </>
          )}
        </div>
        <div className="result__links">
          <a
            className="link-ext"
            href={directionsUrl(station)}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon icon={navigation} size={16} />
            {pickerCopy.directions}
            <Icon icon={externalLink} size={14} />
            <span className="visually-hidden">{pickerCopy.newTab}</span>
          </a>
        </div>
      </article>
      <section className="also" aria-labelledby="also-t">
        <div className="also__head">
          <h3 className="section-label" id="also-t">
            {copy.alsoNearby}
          </h3>
        </div>
        <ul className="also__grid also__list">
          {others.map(({ station: other, km }) => {
            const stop = stations.indexOf(other) + 1;
            return (
              <li className="also__card" key={other.id}>
                <span className="roundel roundel--md" data-stop={stop} aria-hidden="true">
                  {stopLabel(stop)}
                </span>
                <span className="also__text">
                  <span className="also__name">{other.name}</span>
                  <span className="also__meta">{copy.alsoMeta(formatEstimate(km))}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
