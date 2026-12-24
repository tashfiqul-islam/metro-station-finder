import type { Station } from "@metro/core";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import { Icon } from "../../icons/Icon";
import { alert } from "../../icons/shapes/alert";
import { chevronLeft } from "../../icons/shapes/chevron-left";
import { locate as locateIcon } from "../../icons/shapes/locate";
import { locateOff } from "../../icons/shapes/locate-off";
import { refresh } from "../../icons/shapes/refresh";
import { search } from "../../icons/shapes/search";
import { Link } from "../../navigation";
import { PlaceSearch, SEARCH_INPUT_ID } from "../place-search/PlaceSearch";
import { usePlacesAvailable } from "../place-search/use-places-available";
import { copy } from "./copy";
import { formatAccuracy } from "./format";
import { LocationNotice } from "./LocationNotice";
import { LocationResult } from "./LocationResult";
import type { ShownRoute } from "./LocationResult";
import { SearchingMark } from "./SearchingMark";
import { useChosenPlace } from "./use-chosen-place";
import { useLocationFix } from "./use-location-fix";
import { stations, useLocationOutcome } from "./use-location-outcome";
import type { LocationOutcome, Notice } from "./use-location-outcome";

import "../../styles/tokens-parts.css";
import "../../styles/fonts-mono.css";
import "../../styles/components/typography.css";
import "../../styles/components/button.css";
import "../../styles/components/button-rest.css";
import "../../styles/components/notice.css";
import "../../styles/components/empty.css";
import "../../styles/components/empty-rest.css";
import "../../styles/components/status.css";
import "../../styles/components/locate.css";
import "./nearest-station.css";

export type { LocationOutcome } from "./use-location-outcome";
export type { ShownRoute } from "./LocationResult";

interface SliceProps {
  /** Content after the location result (a picked station's result). */
  readonly after?: ReactNode;
  /** A station was picked in the search field: the screen makes it the current result and settles its sheet. */
  readonly onPickStation?: (station: Station, source: "keyboard" | "pointer") => void;
  /** True while a picked station is the current result: the location result is hidden (one current result). */
  readonly suppressed?: boolean;
  /**
   * A location result appeared (the outcome), or a rough fix or a device fix outside the Dhaka area cleared it
   * (null). A place outside the area sends a no-station outcome, so it also replaces a picked station.
   */
  readonly onLocation?: (outcome: LocationOutcome | null) => void;
  /** The directions view's station and route for the map. */
  readonly onRoute?: (route: ShownRoute) => void;
  /** Whether the slice has anything for the sheet: with nothing the map layout draws no sheet at rest. */
  readonly onSheet?: (has: boolean) => void;
  /** Locating began, a result appeared or a notice showed: the screen settles its sheet. */
  readonly onSettle?: () => void;
  /**
   * Counts station picks. A new pick cancels a Use my location in flight and clears a notice: a late fix must not
   * replace the pick, take focus or move the sheet.
   */
  readonly pickSeq?: number;
  /** Clear search or Close: the slice drops its result and notice, and the screen drops its current result. */
  readonly onClear?: () => void;
}

/** The notice text. Recomputed on every render, so it follows place search coming back or going away. */
function noticeText(notice: Notice, searchAvailable: boolean): string {
  const variants =
    notice.kind === "denied"
      ? copy.denied
      : notice.kind === "unavailable"
        ? copy.unavailable
        : notice.kind === "outside"
          ? notice.place
            ? copy.outsidePlace
            : copy.outside
          : notice.meters === null
            ? copy.roughUnknown
            : copy.roughKnown(formatAccuracy(notice.meters));
  return searchAvailable ? variants.search : variants.pick;
}

/** Moves focus to the directions card's start field. */
function focusStart(): void {
  document.querySelector<HTMLElement>(".dir-card button.dir-field")?.focus();
}

/** Moves focus into the search field. */
function focusSearch(): void {
  document.getElementById(SEARCH_INPUT_ID)?.focus();
}

/**
 * The nearest-station slice: renders and wires the outcome (`useLocationOutcome`), the device fix (`useLocationFix`)
 * and the chosen place (`useChosenPlace`).
 */
export function NearestStation({
  after,
  suppressed = false,
  onLocation,
  onRoute,
  onSheet,
  onSettle,
  onPickStation,
  pickSeq = 0,
  onClear,
}: SliceProps) {
  const outcome = useLocationOutcome({ onLocation, onSettle });
  const { locateButton, engage, findMe: locateNow } = useLocationFix({ outcome, pickSeq });
  const place = useChosenPlace(outcome);
  const { locating, notice, shown, searchFailed } = outcome;
  /** The search is open over the directions view to choose another start. */
  const [editing, setEditing] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [seenResult, setSeenResult] = useState(shown?.seq);
  if (seenResult !== shown?.seq) {
    // A new result (or none) ends changing the start: its directions show.
    setSeenResult(shown?.seq);
    // A late result that must not take focus (the rider is typing) keeps the search open under their hands.
    setEditing(shown !== null && !shown.focus);
  }
  const result = shown !== null && !suppressed ? shown : null;
  // Without place suggestions the notices name the station step; the field itself keeps working for station names.
  const { available: searchAvailable } = usePlacesAvailable();

  // Place search went away while a location notice showed: its "Search for a place" action leaves with it. If focus was
  // on that action (its ref cleanup records that), the notice takes it, so the keyboard user is not lost.
  const actionHadFocus = useRef(false);
  useEffect(() => {
    if (searchAvailable) {
      actionHadFocus.current = false;
      return;
    }
    if (!actionHadFocus.current) return;
    actionHadFocus.current = false;
    if (document.activeElement === null || document.activeElement === document.body) {
      document.getElementById("location-notice-text")?.closest<HTMLElement>(".notice")?.focus();
    }
  });

  function findMe(): void {
    actionHadFocus.current = false;
    void locateNow();
  }

  // With place search unavailable there is nothing to move to, so the action is left out.
  const searchLink = !searchAvailable ? null : (
    <button
      type="button"
      className="btn btn--quiet btn--sm"
      onClick={() => {
        // Over the directions view the search may not be drawn: it opens to choose another start, focused.
        if (result === null || editing) focusSearch();
        else setEditing(true);
      }}
      ref={(node) => {
        // The cleanup runs before the node leaves the page, so the button is still active if it had focus.
        return () => {
          if (document.activeElement === node) actionHadFocus.current = true;
        };
      }}
    >
      <Icon icon={search} size={16} />
      {copy.searchLabel}
    </button>
  );
  const retry = (
    <button type="button" className="btn btn--primary btn--sm" onClick={findMe}>
      <Icon icon={refresh} size={16} />
      {copy.tryAgain}
    </button>
  );
  // A failed selection keeps the field; an unavailable library or no connection shows the field's own notice.
  const searchAlert = searchAvailable && searchFailed ? copy.searchUnavailable : null;
  const hasSheet = locating || notice !== null || searchAlert !== null || result !== null;
  useEffect(() => onSheet?.(hasSheet), [onSheet, hasSheet]);

  return (
    <>
      {/* The map owns the screen; the page is named for screen readers and focus on arrival. */}
      <h1 className="visually-hidden">{copy.heading}</h1>
      {result !== null && !editing ? null : (
        <section className="top-card ns-search" aria-labelledby="where-heading">
          <h2 className="visually-hidden" id="where-heading">
            {copy.whereHeading}
          </h2>
          <div className="ns-search__row">
            {editing ? (
              <button
                type="button"
                className="dir-card__btn"
                aria-label={copy.backToDirections}
                onClick={() => {
                  // The Back button is gone with the search: focus goes to the start field it came from, drawn now.
                  flushSync(() => setEditing(false));
                  focusStart();
                }}
              >
                <Icon icon={chevronLeft} size={20} />
              </button>
            ) : null}
            <div
              className="ns-search__field"
              role="presentation"
              onFocus={engage}
              onKeyDown={engage}
            >
              <PlaceSearch
                stations={stations}
                onStation={(station, source) => {
                  // A picked station replaces the directions: nothing is left to go back to.
                  setEditing(false);
                  onPickStation?.(station, source);
                }}
                onPlace={place.choose}
                onPlaceFailure={place.fail}
                focusOnMount={editing}
                onClear={() => {
                  outcome.clear();
                  onClear?.();
                }}
                onEngage={engage}
              />
            </div>
            {/* The one Use my location control, described by the privacy line. */}
            <button
              ref={locateButton}
              type="button"
              className="ns-locate"
              aria-label={copy.locateButton}
              onClick={findMe}
              aria-disabled={locating}
              // The privacy sentence and the full consent text, never the Terms link.
              aria-describedby="consent consent-full"
            >
              <Icon icon={locateIcon} size={22} />
            </button>
          </div>
          <div className="ns-privacy">
            <p className="ns-privacy__line" id="consent">
              {copy.privacy}
            </p>
            <details
              className="ns-privacy__more"
              onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
            >
              <summary>{copy.privacyDetails}</summary>
              <p className="consent">
                <span id="consent-full">{copy.consent}</span>{" "}
                {/* Drawn only while Details is open: a closed disclosure's link is no Tab stop. */}
                {detailsOpen ? <Link href="/terms">{copy.termsLink}</Link> : null}
              </p>
            </details>
          </div>
        </section>
      )}
      {result === null ? null : (
        <div className="ns-section" key={result.seq}>
          <LocationResult
            origin={result.origin}
            place={result.place}
            focus={result.focus}
            source={result.source}
            onRoute={onRoute}
            editing={editing}
            onEdit={() => setEditing(true)}
            onClose={() => {
              outcome.clear();
              onClear?.();
              // The close button is gone with the card: focus goes to the search the rest view shows.
              requestAnimationFrame(focusSearch);
            }}
          />
        </div>
      )}
      {searchAlert !== null && (
        <p className="ns-alert" role="alert">
          {searchAlert}
        </p>
      )}
      {notice !== null && (
        <LocationNotice
          tone={notice.kind === "denied" ? "bad" : "warn"}
          icon={notice.kind === "denied" ? locateOff : alert}
          text={noticeText(notice, searchAvailable)}
          takeFocus={notice.focus}
          source={notice.kind === "outside" ? notice.source : undefined}
          actions={
            // Denied and outside offer no Try again: asking the device again gives the same answer.
            notice.kind === "denied" || notice.kind === "outside" ? (
              searchLink
            ) : (
              <>
                {retry}
                {searchLink}
              </>
            )
          }
        />
      )}
      {/* Always mounted: a region inserted together with its text is announced less reliably. */}
      <output className={locating ? "status" : "visually-hidden"}>
        {locating && (
          <>
            <SearchingMark />
            <span className="status__text">{copy.locating}</span>
            <span className="status__sub">{copy.locatingSub}</span>
          </>
        )}
      </output>
      {after}
    </>
  );
}
