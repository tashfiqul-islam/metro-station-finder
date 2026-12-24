import { baselineDataset } from "@metro/core";
import type { Station, StationDataset, StationId } from "@metro/core";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { alert } from "../../icons/shapes/alert";
import { chevronLeft } from "../../icons/shapes/chevron-left";
import { externalLink } from "../../icons/shapes/external-link";
import { mapPin } from "../../icons/shapes/map-pin";
import { navigation } from "../../icons/shapes/navigation";
import { canGoBackInApp } from "../../navigate";
import { Link, navigate, useNavigations } from "../../navigation";
import { shellCopy } from "../../shell/copy";
import { useMapOverlay } from "../../shell/map/overlay";
import { useSheet } from "../../shell/use-sheet";
import { pickerCopy } from "../station-picker/copy";
import { useShowOnMap } from "../station-picker/show-on-map";
import { directionsUrl, stopLabel } from "../station-picker/station-facts";
import { stationCopy } from "./copy";
import { FaresFromHere } from "./FaresFromHere";
import { fareHref, stationHref } from "./href";
import { Neighbours } from "./Neighbours";

import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/button.css";
import "../../styles/components/button-rest.css";
import "../../styles/components/roundel.css";
import "../../styles/components/route.css";
import "../../styles/components/result.css";
import "../../styles/components/along.css";
import "../../styles/components/empty-rest.css";
import "../../styles/components/notice.css";
import "../../styles/components/station.css";

interface StationScreenProps {
  /** The route's typed query: a station id only, or "unknown" for an id the line lacks. */
  readonly params: { readonly station?: StationId | "unknown" };
  /** The stations and the fare table: the bundled dataset, or a test's table with a gap. */
  readonly dataset?: StationDataset;
}

/**
 * The previous entry when the current one was reached inside the app, else Nearby, so it never steps out of the app. A
 * modified click keeps the browser's own behaviour.
 */
function Back(): ReactElement {
  return (
    <a
      className="back"
      href="/"
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        if (canGoBackInApp()) window.history.back();
        else navigate("/");
      }}
    >
      <Icon icon={chevronLeft} size={18} />
      {stationCopy.back}
    </a>
  );
}

/** No station: the screen's own empty state, with a notice when a link named a station the line lacks. */
function NoStation({ unknown }: { readonly unknown: boolean }): ReactElement {
  return (
    <>
      <div className="screen-head">
        <h1 className="screen-title">{stationCopy.title}</h1>
      </div>
      {unknown ? (
        <output className="notice" data-tone="warn">
          <span className="notice__chip" aria-hidden="true">
            <Icon icon={alert} size={18} />
          </span>
          <span className="notice__body">
            <span className="notice__text">{stationCopy.unknown}</span>
          </span>
        </output>
      ) : null}
      <div className="empty empty--card">
        <p className="empty__text">{stationCopy.emptyText}</p>
        <div className="empty__actions">
          <Link className="btn btn--quiet btn--sm" href="/">
            {stationCopy.emptyLink}
          </Link>
        </div>
      </div>
    </>
  );
}

function Detail({
  station,
  dataset: { stations, fares },
}: {
  readonly station: Station;
  readonly dataset: StationDataset;
}): ReactElement {
  const showOnMap = useShowOnMap();
  const position = stations.indexOf(station) + 1;
  const { lat, lng } = station.coordinate;
  return (
    <>
      <Back />
      <div className="detail-head">
        <span className="roundel roundel--xl" data-stop={position} aria-hidden="true">
          {stopLabel(position)}
        </span>
        <div className="detail-head__text">
          <p className="eyebrow">{stationCopy.stop(position, stations.length)}</p>
          <h1 className="detail-head__name">{station.name}</h1>
          {station.bn === undefined ? null : (
            <p className="station-bn" lang="bn">
              {station.bn}
            </p>
          )}
        </div>
      </div>
      <Neighbours station={station} stations={stations} />
      <dl className="card info">
        <dt className="info__k">{stationCopy.coordinates}</dt>
        <dd className="info__v info__v--mono">{stationCopy.coordinate(lat, lng)}</dd>
      </dl>
      <div className="action-grid">
        <button
          type="button"
          className="btn btn--quiet"
          onClick={() => navigate(fareHref({ from: station.id }))}
        >
          <span className="route__dot route__dot--from" aria-hidden="true" />
          {stationCopy.setOrigin}
        </button>
        <button
          type="button"
          className="btn btn--quiet"
          onClick={() => navigate(fareHref({ to: station.id }))}
        >
          <span className="route__dot route__dot--to" aria-hidden="true" />
          {stationCopy.setDestination}
        </button>
        <button type="button" className="btn btn--quiet" onClick={showOnMap}>
          <Icon icon={mapPin} size={18} />
          {pickerCopy.showOnMap}
        </button>
      </div>
      <div className="result__links">
        <a
          className="link-ext"
          href={directionsUrl(null, station.maps, "walk")}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Icon icon={navigation} size={16} />
          {pickerCopy.directions}
          <Icon icon={externalLink} size={14} />
          <span className="visually-hidden">{pickerCopy.newTab}</span>
        </a>
      </div>
      <FaresFromHere station={station} stations={stations} fares={fares} />
    </>
  );
}

/** The path of an old station link, `/station?station=<id>`. */
const OLD_LINK = /^\/station\/?$/u;
/** This route's own entry: the old link's path or a station's page. */
const STATION_ENTRY = /^\/station(?:\/[^/]+)?\/?$/u;

/**
 * Station detail: one station's place on the line, its coordinate, its fares to every other station, and the ways on
 * from it: Route and fare with it as either end, the map, and Google Maps directions. On each arrival a peeking sheet
 * opens to half.
 */
export default function StationScreen({
  params,
  dataset = baselineDataset,
}: StationScreenProps): ReactElement {
  const named = params.station;
  const station = dataset.stations.find((each) => each.id === named) ?? null;
  const id = station?.id ?? null;
  /** The station the last link named, kept once the URL is corrected to `/station`, so the empty state can say so. */
  const [lastNamed, setLastNamed] = useState(named);
  if (named !== undefined && named !== lastNamed) setLastNamed(named);
  const unknown =
    lastNamed !== undefined && !dataset.stations.some((each) => each.id === lastNamed);
  const { snap, setSnap } = useSheet();
  /** A station has arrived: a peeking sheet opens to half; the empty state leaves the sheet as it is. */
  const arrive = useEffectEvent((shown: StationId | null): void => {
    if (shown !== null && snap === "peek") setSnap("half");
  });
  // Each new station, and each show of the kept screen: a hidden `Activity` destroys effects and showing it
  // re-creates them.
  useEffect(() => arrive(id), [id]);
  // An old link, `/station?station=<id>`, becomes the station's own page in place; a Cloudflare `_redirects` rule cannot
  // match a query string. On each navigation too, as a Back or Forward to an old link can keep the same id.
  const navigations = useNavigations();
  /** Replaces an old link of `shown` with its page; `_navigation` only names the navigation that runs it. */
  const toPage = useEffectEvent((shown: StationId | null, _navigation: number): void => {
    const { pathname, search } = window.location;
    if (shown !== null && OLD_LINK.test(pathname) && search !== "")
      navigate(stationHref(shown), { replace: true });
    // A link to a station the line lacks becomes `/station` in place.
    else if (shown === null && named !== undefined && STATION_ENTRY.test(pathname))
      navigate("/station", { replace: true });
  });
  useEffect(() => toPage(id, navigations), [id, navigations]);
  // `AppRoutes` sets the route's title in a layout effect, which runs before this one.
  const title = station === null ? stationCopy.title : stationCopy.pageTitle(station.name);
  useEffect(() => {
    document.title = shellCopy.documentTitle(title);
  }, [title]);

  // `useMapOverlay` sends only an overlay that draws something new, so a fresh object per render costs nothing.
  useMapOverlay({ highlighted: id === null ? [] : [id], position: null, trip: null, walk: null });

  return station === null ? (
    <NoStation unknown={unknown} />
  ) : (
    <Detail station={station} dataset={dataset} />
  );
}
