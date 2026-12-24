import type { Coordinate, Station } from "@metro/core";
import { useEffect, useId, useRef } from "react";
import type { ReactElement } from "react";

import type { PlaceSuggestion } from "../../adapters/maps/context";
import { Icon } from "../../icons/Icon";
import { locate } from "../../icons/shapes/locate";
import { search } from "../../icons/shapes/search";
import { wifiOff } from "../../icons/shapes/wifi-off";
import { x } from "../../icons/shapes/x";
import { revealOption } from "../../ui/reveal-option";
import { copy as nearestCopy } from "../nearest-station/copy";
import { searchCopy } from "./copy";
import type { Row } from "./model";
import { SearchOption } from "./SearchOption";
import type { ChoiceSource } from "./use-place-choice";
import { useSearchField } from "./use-search-field";
import { useSlashFocus } from "./use-slash-focus";

import "../../styles/tokens-parts.css";
import "../../styles/components/fields.css";
import "../../styles/components/search.css";
import "../../styles/components/button.css";
import "../../styles/components/notice.css";
import "../../styles/components/roundel.css";
import "../../styles/components/line-card.css";
import "../../styles/components/empty.css";
import "../../styles/components/status.css";
import "./place-search.css";

/** The id of the field, so a notice's "Search for a place" can move focus to it. */
export const SEARCH_INPUT_ID = "place-search-input";

interface PlaceSearchProps {
  readonly stations: readonly Station[];
  /** A station was chosen: by Enter (`keyboard`) or a click or tap on an option (`pointer`). */
  readonly onStation: (station: Station, source: "keyboard" | "pointer") => void;
  /** A place was chosen and its location fetched; `place` is the suggestion: its name, address line and Google place ID. */
  readonly onPlace: (location: Coordinate, place: PlaceSuggestion, source: ChoiceSource) => void;
  /** The chosen place's location could not be fetched. Carries no cause on purpose. */
  readonly onPlaceFailure: () => void;
  /**
   * The locate button inside the field: the same action as "Use my location". Left out, the field draws none: the
   * screen has its own one control (planning#355).
   */
  readonly onLocate?: (() => void) | undefined;
  /** The rider typed, cleared or asked for the full list: the sheet opens to full so the list has room. */
  readonly onEngage: () => void;
  /** The Clear search button emptied the field: the screen drops its current result (planning#348 M3). */
  readonly onClear: () => void;
  /** The field takes focus as it mounts (the start of the directions view is being changed). */
  readonly focusOnMount?: boolean | undefined;
}

/**
 * The one search field of Nearby (METRO-163): a WAI-ARIA editable combobox with list autocomplete over stations
 * (matched here, working offline) and places (Google, through the adapter's `PlaceSearchService`). DOM focus stays
 * on the input and `aria-activedescendant` names the active option. ArrowDown and ArrowUp move across both groups
 * and wrap; Enter chooses; Escape closes the list, then clears the text; Home, End and the arrows keep their caret
 * meaning. "/" focuses the field from anywhere outside a text field.
 *
 * Places follow the volume rules of ADR-0009 amendment 5 (`placeQuery`, 180 ms) and are followed by the
 * "Google Maps" attribution row, right after the list and outside it, so each group holds only its label and its
 * options (planning#243). When places cannot be asked for, the Places group is left out, the unavailable notice
 * shows in the status region under the list, and station names keep working. The first station is active
 * while typing, so Enter picks it; a place is never active until the rider moves to it (a place choice costs a
 * request).
 */
export function PlaceSearch({
  stations,
  onStation,
  onPlace,
  onPlaceFailure,
  onLocate,
  onEngage,
  onClear,
  focusOnMount = false,
}: PlaceSearchProps): ReactElement {
  const base = useId();
  const listId = `${base}-list`;
  const optionId = (row: Row): string => `${base}-${row.key}`;
  const input = useRef<HTMLInputElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const field = useSearchField({ stations, input, onStation, onPlace, onPlaceFailure, onEngage });
  const { text, shown, expanded, activeRow, status } = field;
  const { rows, noMatch } = shown;
  const activeId = activeRow === undefined ? undefined : optionId(activeRow);
  // Places asked for and unavailable (a failed request, no service), or none can be: the status region shows it.
  const notice = !shown.available || shown.view === "unavailable";
  const stationRows = rows.filter((row) => row.kind === "station");
  const placeRows = rows.filter((row) => row.kind === "place");

  useEffect(() => {
    if (activeId !== undefined) revealOption(activeId);
  }, [activeId]);

  // When the list opens, the field and the list below it are brought into view: "nearest" does nothing when they
  // already are, and otherwise scrolls the least. Instant, so reduced motion needs no special case.
  useEffect(() => {
    if (expanded && typeof region.current?.scrollIntoView === "function") {
      region.current.scrollIntoView({ block: "nearest" });
    }
  }, [expanded]);

  useSlashFocus(input);
  useEffect(() => {
    if (focusOnMount) input.current?.focus();
  }, [focusOnMount]);

  const renderRow = (row: Row): ReactElement => (
    <SearchOption
      key={row.key}
      row={row}
      id={optionId(row)}
      active={row.key === activeRow?.key}
      stations={stations}
      onChoose={field.chooseRow}
    />
  );

  const stationsLabelId = `${base}-stations`;
  const placesLabelId = `${base}-places`;
  return (
    <div className="search-block" ref={region}>
      <label className="visually-hidden" htmlFor={SEARCH_INPUT_ID}>
        {searchCopy.label}
      </label>
      <div className="search search--place" data-filled={text === "" ? undefined : ""}>
        <span className="search__lead" aria-hidden="true">
          <Icon icon={search} size={18} />
        </span>
        <input
          ref={input}
          id={SEARCH_INPUT_ID}
          className="search__input"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={activeId}
          autoComplete="off"
          enterKeyHint="search"
          spellCheck={false}
          placeholder={searchCopy.placeholder}
          value={text}
          onChange={field.onChange}
          onKeyDown={field.onKeyDown}
          onFocus={field.onFocus}
          onBlur={field.onBlur}
        />
        {text === "" ? null : (
          <button
            type="button"
            className="search__clear"
            aria-label={searchCopy.clear}
            onClick={() => {
              field.clear();
              onClear();
            }}
          >
            <Icon icon={x} size={16} />
          </button>
        )}
        {onLocate === undefined ? null : (
          <>
            <span className="search__sep" aria-hidden="true" />
            <button
              type="button"
              className="search__locate"
              aria-label={searchCopy.locate}
              // The pointer twin of the page's own "Use my location" button, which follows it: one Tab stop for the
              // action, not two in a row with one name (planning#301), and one button for a screen reader (planning#304).
              tabIndex={-1}
              aria-hidden="true"
              onClick={() => {
                field.abandon();
                onLocate();
              }}
            >
              <Icon icon={locate} size={18} />
            </button>
          </>
        )}
      </div>
      <div
        className="listbox"
        id={listId}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox popup: a native select cannot hold the roundel and the two-line option
        role="listbox"
        tabIndex={-1}
        aria-label={searchCopy.listLabel}
        hidden={!expanded}
        // The input keeps focus: a press on an option or on the scrollbar must not blur it.
        onMouseDown={(event) => event.preventDefault()}
      >
        {expanded && stationRows.length > 0 ? (
          <div
            className="listbox__set"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset breaks option ownership: Chromium exposes its options as generic (planning#242)
            role="group"
            aria-labelledby={stationsLabelId}
          >
            <p className="listbox__group" id={stationsLabelId}>
              {shown.recent ? searchCopy.recentGroup : searchCopy.stationsGroup}
            </p>
            {stationRows.map((row) => renderRow(row))}
          </div>
        ) : null}
        {expanded && placeRows.length > 0 ? (
          <div
            className="listbox__set"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset breaks option ownership: Chromium exposes its options as generic (planning#242)
            role="group"
            aria-labelledby={placesLabelId}
          >
            <p className="listbox__group" id={placesLabelId}>
              {searchCopy.placesGroup}
            </p>
            {placeRows.map((row) => renderRow(row))}
          </div>
        ) : null}
      </div>
      {/* Google's attribution (ADR-0009 amendment 6) follows the list, outside it: a listbox group holds only options. */}
      {expanded && placeRows.length > 0 ? (
        <p className="search__attr" translate="no">
          {searchCopy.attribution}
        </p>
      ) : null}
      <div className={noMatch ? "empty" : "search__feedback"}>
        <output className={noMatch ? "empty__title" : "visually-hidden"}>{status}</output>
        {noMatch ? (
          <>
            <span className="empty__text">{searchCopy.noMatchHint}</span>
            <span className="empty__actions">
              <button type="button" className="btn btn--primary btn--sm" onClick={field.browseAll}>
                {searchCopy.browse(stations.length)}
              </button>
            </span>
          </>
        ) : null}
      </div>
      {/* A status region that is always mounted. A notice that appears later (a failed load, a failed request, the connection back) fills a region that was already there, which is the reliable way to be announced; one that is there from the first render is simply part of the page. */}
      <output className={notice ? undefined : "visually-hidden"}>
        {notice ? (
          <div className="notice" data-tone="warn" data-size="sm">
            <span className="notice__chip" aria-hidden="true">
              <Icon icon={shown.online ? search : wifiOff} size={16} />
            </span>
            <div className="notice__body">
              <p className="notice__text">
                {shown.online ? nearestCopy.searchUnavailable : nearestCopy.searchNoConnection}
              </p>
            </div>
          </div>
        ) : null}
      </output>
    </div>
  );
}
