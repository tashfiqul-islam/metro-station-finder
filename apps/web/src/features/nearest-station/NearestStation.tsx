import type { Coordinate, Station } from "@metro/core";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { Icon } from "../../icons/Icon";
import { alert } from "../../icons/shapes/alert";
import { chevronRight } from "../../icons/shapes/chevron-right";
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

interface SliceProps {
  /** Content between the location controls and the result (a picked station's result, METRO-112). */
  readonly after?: ReactNode;
  /** A station was picked in the search field: the screen makes it the current result and settles its sheet. */
  readonly onPickStation?: (station: Station, source: "keyboard" | "pointer") => void;
  /** True while a picked station is the current result: the location result is hidden (one current result). */
  readonly suppressed?: boolean;
  /**
   * A location result appeared (the outcome), or a rough fix or a device fix outside the Dhaka area cleared it
   * (null). A place outside the area sends a no-station outcome, so it also replaces a picked station (planning#336).
   */
  readonly onLocation?: (outcome: LocationOutcome | null) => void;
  /** The shown result's walking route path for the map (planning#345); null while loading or after a failure. */
  readonly onPath?: (path: readonly Coordinate[] | null) => void;
  /** Locating began, a result appeared or a notice showed: the screen snaps its sheet to half. */
  readonly onSettle?: () => void;
  /**
   * The user is typing in the search field: the screen opens its sheet to full, so the suggestion popup has room
   * above the fold (METRO-112, METRO-163). Focus alone does not call it, so Tab through the page never changes
   * the sheet.
   */
  readonly onSearchEngage?: () => void;
  /**
   * Counts station picks (the picker, METRO-112). A new pick cancels a Use my location in flight and clears a
   * notice: the pick is the user's latest choice, and a late fix must not replace it, take focus or move the
   * sheet.
   */
  readonly pickSeq?: number;
  /**
   * Clear search emptied the field (planning#348 M3): the location result, a notice and an answer still on its way
   * are dropped here, and the screen drops its current result (a picked station) and the map's marks.
   */
  readonly onClear?: () => void;
}

/**
 * The notice text. Its suggested next step names only what is available right now (METRO-120): searching for a
 * place while place search is available, picking a station while it is not. Recomputed on every render, so the
 * text follows the connection coming back or going away while the notice is showing.
 */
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

/** "Search for a place" in a notice: moves focus into the search field. */
function focusSearch(): void {
  document.getElementById(SEARCH_INPUT_ID)?.focus();
}

/**
 * The nearest-station slice: renders and wires the outcome (`useLocationOutcome`), the device fix
 * (`useLocationFix`) and the chosen place (`useChosenPlace`). It reads Maps through `useMaps()` under the app's one
 * provider (planning#177), so tests wrap it in a fake provider and never load Google.
 */
export function NearestStation({
  after,
  suppressed = false,
  onLocation,
  onPath,
  onSettle,
  onSearchEngage,
  onPickStation,
  pickSeq = 0,
  onClear,
}: SliceProps) {
  const outcome = useLocationOutcome({ onLocation, onSettle });
  const { locateButton, engage, findMe: locateNow } = useLocationFix({ outcome, pickSeq });
  const place = useChosenPlace(outcome);
  const { locating, notice, shown, searchFailed } = outcome;
  // Offline, no key or a library that failed to load: place suggestions are not offered and the notices name the
  // station step; the field itself keeps working for station names (METRO-163).
  const { available: searchAvailable } = usePlacesAvailable();

  // Place search went away while a location notice showed (METRO-120): its "Search for a place" action leaves with
  // it. If focus was on that action it fell to the page; the notice takes it, so the keyboard user is not lost.
  // Only when that action really had focus as it was removed (its ref cleanup records that): a user who clicked
  // the blank page keeps focus there. A flag set while search is available is dropped after each commit.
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

  // With place search unavailable (the library failed or has no key) there is nothing to move to, so the action
  // is left out and the notice keeps Try again (or, for denied, nothing: the notice itself takes focus).
  const searchLink = !searchAvailable ? null : (
    <button
      type="button"
      className="btn btn--quiet btn--sm"
      onClick={focusSearch}
      ref={(node) => {
        // The cleanup runs as React detaches the button, before the node leaves the page, so activeElement is
        // still the button if it had focus.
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
  // A failed selection keeps the field (the user can search again); an unavailable library or no connection shows
  // the field's own notice.
  const searchAlert = searchAvailable && searchFailed ? copy.searchUnavailable : null;

  return (
    <>
      <h1 className="screen-title">{copy.heading}</h1>
      <p className="ns-lede">{copy.intro}</p>
      <section className="ns-section" aria-labelledby="where-heading">
        <h2 className="section-label" id="where-heading">
          {copy.whereHeading}
        </h2>
        <div role="presentation" onFocus={engage} onKeyDown={engage}>
          <PlaceSearch
            stations={stations}
            onStation={(station, source) => onPickStation?.(station, source)}
            onPlace={place.choose}
            onPlaceFailure={place.fail}
            onLocate={findMe}
            onClear={() => {
              outcome.clear();
              onClear?.();
            }}
            onEngage={() => {
              engage();
              onSearchEngage?.();
            }}
          />
        </div>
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
        <button
          ref={locateButton}
          type="button"
          className="locate"
          onClick={findMe}
          aria-disabled={locating}
          aria-describedby="consent"
        >
          <span className="locate__icon">
            <Icon icon={locateIcon} size={24} />
          </span>
          <span className="locate__text">
            <span className="locate__title">{copy.locateButton}</span>
          </span>
          <Icon icon={chevronRight} size={20} />
        </button>
        {/* The status sits right under the button, so it is in view when the sheet settles at half. */}
        {/* Mounted from the start and empty, so the status is announced when it fills (a region inserted with its text is announced less reliably). Empty it takes no room. */}
        <output className={locating ? "status" : "visually-hidden"}>
          {locating && (
            <>
              <SearchingMark />
              <span className="status__text">{copy.locating}</span>
              <span className="status__sub">{copy.locatingSub}</span>
            </>
          )}
        </output>
        <p className="consent" id="consent">
          <span>{copy.consent}</span>{" "}
          {/* planning#356: the full privacy facts and the Google Maps notice, inline so it is not a separate target. */}
          <Link href="/terms">{copy.termsLink}</Link>
        </p>
      </section>

      {after}

      {shown !== null && !suppressed && (
        <div className="ns-section" key={shown.seq}>
          <LocationResult origin={shown.origin} focus={shown.focus} onPath={onPath} />
        </div>
      )}
    </>
  );
}
