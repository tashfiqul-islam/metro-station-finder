import type { Coordinate, Station } from "@metro/core";
import { useEffect, useId, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent, ReactElement } from "react";

import { useMaps } from "../../adapters/maps/context";
import type { PlaceSearchService, PlaceSuggestion } from "../../adapters/maps/context";
import { Icon } from "../../icons/Icon";
import { chevronRight } from "../../icons/shapes/chevron-right";
import { locate } from "../../icons/shapes/locate";
import { mapPin } from "../../icons/shapes/map-pin";
import { search } from "../../icons/shapes/search";
import { wifiOff } from "../../icons/shapes/wifi-off";
import { x } from "../../icons/shapes/x";
import { splitName } from "../../stations/match";
import { revealOption } from "../../ui/reveal-option";
import { copy as nearestCopy } from "../nearest-station/copy";
import { stopLabel } from "../station-picker/station-facts";
import { searchCopy } from "./copy";
import { buildRows, listStations, placesView, recentStations } from "./model";
import type { Row } from "./model";
import { addRecent, useRecents } from "./recents";
import { usePlaceSuggestions } from "./use-place-suggestions";
import { usePlacesAvailable } from "./use-places-available";
import { usePressHold } from "./use-press-hold";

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
  /** A place was chosen and its location fetched. */
  readonly onPlace: (location: Coordinate) => void;
  /** The chosen place's location could not be fetched. Carries no cause on purpose. */
  readonly onPlaceFailure: () => void;
  /** The locate button inside the field: the same action as "Use my location". */
  readonly onLocate: () => void;
  /** The rider typed, cleared or asked for the full list: the sheet opens to full so the list has room. */
  readonly onEngage: () => void;
}

/** True when a key press lands in something the rider types into, where "/" is a character. */
function isTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** The matched part of a name in bold: the three parts around the range. */
function MatchedName({
  name,
  range,
}: {
  readonly name: string;
  readonly range: readonly [number, number] | null;
}): ReactElement {
  const [before, hit, after] = splitName(name, range);
  return (
    <span className="option__name">
      {before}
      {hit === "" ? null : <span className="option__match">{hit}</span>}
      {after}
    </span>
  );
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
}: PlaceSearchProps): ReactElement {
  const base = useId();
  const listId = `${base}-list`;
  const optionId = (row: Row): string => `${base}-${row.key}`;
  const { places: service, load } = useMaps();
  const { available, online } = usePlacesAvailable();

  const input = useRef<HTMLInputElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  /** `undefined`: the first station (while typing); `null`: none (the caret keys); a key: that row. */
  const [activeKey, setActiveKey] = useState<string | null | undefined>();
  /** True from the first keystroke until a pick, a clear or Browse all: only typed text is searched. */
  const [typed, setTyped] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  /** Counts choices and clears, so a place answering after a later choice is dropped. */
  const latest = useRef(0);

  const suggestions = usePlaceSuggestions({
    stations,
    typed: typed ? text : "",
    unavailable: !available,
    service,
    load,
  });
  const recentIds = useRecents();
  // planning#308: the focused empty field lists the recent stations instead of nothing.
  const recent = text === "" && !browsing;
  const stationMatches = recent
    ? recentStations(stations, recentIds)
    : listStations(stations, typed || browsing ? text : "", browsing);
  const view = placesView(suggestions.wanted, !available || suggestions.failed, suggestions.places);
  const stationCount = stationMatches.length;
  const liveRows = buildRows(stationMatches, view === "list" ? suggestions.places : []);
  const searching = typed && text.trim() !== "";
  /**
   * Everything the list and its status show, computed together from one state. While a pointer press is in
   * progress the model of the moment the press began is kept whole (METRO-124, METRO-163): places that arrive
   * between the press and its release would grow the list and move the control under the pointer, so the release
   * would land elsewhere. Rows, "no match", the unavailable notice and the count are all from the same snapshot,
   * so the status never says "no match" about results that are only held back; the newest state shows when the
   * press ends.
   */
  const live = {
    rows: liveRows,
    recent,
    view,
    noMatch: searching && liveRows.length === 0 && !suggestions.pending,
    // planning#303 (parity R2): Places was asked and answered, so "no match" covers places too.
    placesAsked: suggestions.wanted && view !== "unavailable",
    stationCount,
    placeCount: liveRows.length - stationCount,
    available,
    online,
  };
  // METRO-124: a press on a control outside the list blurs the input at its mousedown. Closing the list then
  // collapses the content, the scrolled panel clamps its scroll position and the control slides away from under
  // the pointer, so the click lands elsewhere. The close waits for the press to end; a blur with no press in
  // progress (Tab, a programmatic focus) closes at once.
  const hold = usePressHold(live, () => {
    setOpen(false);
    setActiveKey(null);
    setBrowsing(false);
  });
  const { shown } = hold;
  const { rows } = shown;
  /** The active row of a list: the key the rider moved to, else the first station while typing. */
  const activeIn = (list: readonly Row[]): Row | undefined => {
    if (!open || list.length === 0) return undefined;
    if (activeKey !== undefined) return list.find((row) => row.key === activeKey);
    // A recent is never active until the rider moves to it: nothing is being typed (planning#308).
    return recent ? undefined : list.find((row) => row.kind === "station");
  };
  const expanded = open && rows.length > 0;
  const activeRow = activeIn(rows);
  const activeId = activeRow === undefined ? undefined : optionId(activeRow);
  const { noMatch } = shown;
  // Places asked for and unavailable (a failed request, no service), or none can be: the status region shows it.
  const notice = !shown.available || shown.view === "unavailable";
  const stationRows = rows.filter((row) => row.kind === "station");
  const placeRows = rows.filter((row) => row.kind === "place");
  // planning#304: the list focus opens (the recents) or Browse all opens is announced as typing's list is.
  const opened = !expanded
    ? ""
    : shown.recent
      ? searchCopy.recentCount(shown.stationCount)
      : browsing
        ? searchCopy.allCount(shown.stationCount)
        : "";
  const status = !searching
    ? opened
    : noMatch
      ? shown.placesAsked
        ? searchCopy.noPlaceMatch
        : searchCopy.noMatch
      : searchCopy.count(shown.stationCount, shown.placeCount);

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

  // "/" focuses the field from anywhere outside a text field (handoff: Search).
  useEffect(() => {
    const slash = (event: globalThis.KeyboardEvent): void => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.defaultPrevented || isTextTarget(event.target)) return;
      event.preventDefault();
      input.current?.focus();
    };
    document.addEventListener("keydown", slash);
    return () => document.removeEventListener("keydown", slash);
  }, []);

  function settle(next: string): void {
    setText(next);
    setTyped(false);
    setBrowsing(false);
    setOpen(false);
    setActiveKey(null);
  }

  function chooseStation(station: Station, source: "keyboard" | "pointer"): void {
    latest.current += 1;
    settle(station.name);
    addRecent(station.id);
    onStation(station, source);
  }

  function choosePlace(suggestion: PlaceSuggestion): void {
    latest.current += 1;
    const mine = latest.current;
    settle(suggestion.name);
    if (service === null) {
      onPlaceFailure();
      return;
    }
    void fetchLocation(service, suggestion, mine);
  }

  async function fetchLocation(
    from: PlaceSearchService,
    suggestion: PlaceSuggestion,
    mine: number,
  ): Promise<void> {
    try {
      const location = await from.choose(suggestion);
      if (mine === latest.current) onPlace(location);
    } catch {
      // The cause is dropped on purpose: its message can carry the typed text or a coordinate.
      if (mine === latest.current) onPlaceFailure();
    }
  }

  function chooseRow(row: Row, source: "keyboard" | "pointer"): void {
    if (row.kind === "station") chooseStation(row.match.station, source);
    else choosePlace(row.suggestion);
  }

  function onChange(event: ChangeEvent<HTMLInputElement>): void {
    const next = event.target.value;
    // New text (typed, pasted, dictated, autofilled) ends any hold: the list must follow the text.
    hold.release();
    latest.current += 1;
    setText(next);
    setTyped(true);
    setBrowsing(false);
    setOpen(true);
    setActiveKey(undefined);
    onEngage();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    // An input method editor owns the keys while it composes (Enter confirms a candidate, arrows pick one):
    // none of them is ours. `key` is "Process" or the keyCode 229 in browsers that do not set isComposing.
    if (
      event.nativeEvent.isComposing ||
      event.key === "Process" ||
      event.nativeEvent.keyCode === 229
    )
      return;
    // A key ends any hold, so it acts on the live list, never on rows that were only held.
    const count = liveRows.length;
    const liveActive = activeIn(liveRows);
    const liveExpanded = open && count > 0;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        if (count === 0) return;
        event.preventDefault();
        const down = event.key === "ArrowDown";
        const index = liveActive === undefined ? -1 : liveRows.indexOf(liveActive);
        const next = down ? (index + 1) % count : index <= 0 ? count - 1 : index - 1;
        if (!liveExpanded) {
          setOpen(true);
          onEngage();
          setActiveKey(liveRows[down ? 0 : count - 1]?.key);
        } else {
          setActiveKey(liveRows[next]?.key);
        }
        return;
      }
      case "Enter": {
        if (liveActive === undefined) return;
        event.preventDefault();
        chooseRow(liveActive, "keyboard");
        return;
      }
      case "Escape": {
        if (liveExpanded) {
          event.preventDefault();
          setOpen(false);
          setActiveKey(null);
        } else if (text !== "") {
          event.preventDefault();
          latest.current += 1;
          setText("");
          setTyped(false);
          setBrowsing(false);
        }
        return;
      }
      case "Home":
      case "End":
      case "ArrowLeft":
      case "ArrowRight": {
        // The caret moves (the browser's own behaviour); the list no longer has an active option (the APG
        // listbox popup returns visual focus to the textbox on these keys).
        setActiveKey(null);
        return;
      }
      default:
    }
  }

  function clear(): void {
    latest.current += 1;
    setText("");
    setTyped(false);
    setBrowsing(false);
    // The field is focused and empty again: the recents show (planning#308).
    setOpen(true);
    setActiveKey(null);
    input.current?.focus();
  }

  function browseAll(): void {
    latest.current += 1;
    setText("");
    setTyped(false);
    setBrowsing(true);
    setOpen(true);
    setActiveKey(undefined);
    onEngage();
    input.current?.focus();
  }

  function renderRow(row: Row): ReactElement {
    const active = row.key === activeRow?.key;
    const shell = (children: ReactElement): ReactElement => (
      // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- ARIA combobox option: focus stays on the input, keys are handled there (aria-activedescendant)
      <div
        key={row.key}
        id={optionId(row)}
        className="option"
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native option cannot hold the roundel and the two-line text
        role="option"
        aria-selected={active}
        // detail 0 is a virtual click (screen reader, switch, voice): those users keep the ring.
        onClick={(event) => chooseRow(row, event.detail === 0 ? "keyboard" : "pointer")}
      >
        {children}
      </div>
    );
    if (row.kind === "station") {
      const { station, range } = row.match;
      const position = stations.indexOf(station) + 1;
      return shell(
        <>
          <span className="roundel roundel--md" data-stop={position} aria-hidden="true">
            {stopLabel(position)}
          </span>
          <span className="option__text">
            <MatchedName name={station.name} range={range} />
            <span className="option__sub">{searchCopy.stop(position, stations.length)}</span>
          </span>
          <span className="option__end" aria-hidden="true">
            <Icon icon={chevronRight} size={16} />
          </span>
        </>,
      );
    }
    const { suggestion } = row;
    return shell(
      <>
        <span className="line-card__icon" aria-hidden="true">
          <Icon icon={mapPin} size={16} />
        </span>
        <span className="option__text">
          <MatchedName name={suggestion.name} range={suggestion.range} />
          {suggestion.detail === "" ? null : (
            <span className="option__sub">{suggestion.detail}</span>
          )}
        </span>
      </>,
    );
  }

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
          onChange={onChange}
          onKeyDown={onKeyDown}
          onFocus={() => {
            hold.cancelClose();
            // planning#308: the focused empty field shows the recents, with room for them, as typing does.
            if (recent) {
              setOpen(true);
              if (stationMatches.length > 0) onEngage();
            }
            // The first focus of the search field loads Google (ADR-0009 amendment 3); idempotent. Offline it
            // asks nothing, so nothing loads without an interaction made online (planning#197 AC7).
            if (online) load();
          }}
          onBlur={() => {
            if (hold.isPressed()) {
              hold.closeWhenReleased();
              return;
            }
            setOpen(false);
            setActiveKey(null);
            // Leaving ends Browse all: a later focus shows the recents again (planning#308).
            setBrowsing(false);
          }}
        />
        {text === "" ? null : (
          <button
            type="button"
            className="search__clear"
            aria-label={searchCopy.clear}
            onClick={clear}
          >
            <Icon icon={x} size={16} />
          </button>
        )}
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
            suggestions.abandon();
            onLocate();
          }}
        >
          <Icon icon={locate} size={18} />
        </button>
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
              <button type="button" className="btn btn--primary btn--sm" onClick={browseAll}>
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
