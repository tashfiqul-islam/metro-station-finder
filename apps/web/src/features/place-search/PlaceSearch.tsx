import type { Coordinate, Station } from "@metro/core";
import { useEffect, useId, useRef } from "react";
import type { ReactElement } from "react";

import type { PlaceSuggestion } from "../../adapters/maps/context";
import { Icon } from "../../icons/Icon";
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
  /** A place was chosen and its location fetched; `place` is the suggestion. */
  readonly onPlace: (location: Coordinate, place: PlaceSuggestion, source: ChoiceSource) => void;
  /** The chosen place's location could not be fetched. Carries no cause on purpose. */
  readonly onPlaceFailure: () => void;
  /** The rider used the field (typed, cleared or opened a list): a late position fix then leaves focus and the sheet alone. */
  readonly onEngage: () => void;
  /** The Clear search button emptied the field: the screen drops its current result. */
  readonly onClear: () => void;
  /** The field takes focus as it mounts (the start of the directions view is being changed). */
  readonly focusOnMount?: boolean | undefined;
}

/**
 * The one search field of Nearby: a WAI-ARIA editable combobox with list autocomplete over stations (matched here,
 * working offline) and places (Google, through the adapter). DOM focus stays on the input and `aria-activedescendant`
 * names the active option. ArrowDown and ArrowUp move across both groups and wrap; Enter chooses; Escape closes the
 * list, then clears the text.
 *
 * The first station is active while typing, so Enter picks it; a place is never active until the rider moves to it, as
 * a place choice costs a request. When places cannot be asked for, a notice shows and station names keep working.
 */
export function PlaceSearch({
  stations,
  onStation,
  onPlace,
  onPlaceFailure,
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
  // Places cannot be asked for, or the request failed.
  const notice = !shown.available || shown.view === "unavailable";
  const stationRows = rows.filter((row) => row.kind === "station");
  const placeRows = rows.filter((row) => row.kind === "place");

  useEffect(() => {
    if (activeId !== undefined) revealOption(activeId);
  }, [activeId]);

  // When the list opens, the field and the list below it are brought into view; "nearest" scrolls the least.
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
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset breaks option ownership: Chromium exposes its options as generic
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
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a fieldset breaks option ownership: Chromium exposes its options as generic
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
      {/* Google's attribution follows the list, outside it: a listbox group holds only options. */}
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
      {/* Always mounted: a region inserted together with its text is announced less reliably. */}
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
