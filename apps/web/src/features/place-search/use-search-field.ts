import type { Coordinate, Station } from "@metro/core";
import { useState } from "react";
import type { ChangeEvent, KeyboardEvent, RefObject } from "react";

import { useMaps } from "../../adapters/maps/context";
import type { PlaceSuggestion } from "../../adapters/maps/context";
import { buildRows, listStations, placesView, recentStations, statusText } from "./model";
import type { Row } from "./model";
import { addRecent, useRecents } from "./recents";
import { usePlaceChoice } from "./use-place-choice";
import type { ChoiceSource } from "./use-place-choice";
import { usePlaceSuggestions } from "./use-place-suggestions";
import { usePlacesAvailable } from "./use-places-available";
import { usePressHold } from "./use-press-hold";

interface Arguments {
  readonly stations: readonly Station[];
  readonly input: RefObject<HTMLInputElement | null>;
  readonly onStation: (station: Station, source: "keyboard" | "pointer") => void;
  readonly onPlace: (location: Coordinate, place: PlaceSuggestion, source: ChoiceSource) => void;
  readonly onPlaceFailure: () => void;
  readonly onEngage: () => void;
}

/**
 * The state and key handling of the one search field (METRO-163): the combobox state, the station and place
 * suggestions (`usePlaceSuggestions`), the place choice (`usePlaceChoice`) and the press hold, wired as
 * `PlaceSearch` draws them. No markup here.
 */
export function useSearchField({
  stations,
  input,
  onStation,
  onPlace,
  onPlaceFailure,
  onEngage,
}: Arguments) {
  const { places: service, load } = useMaps();
  const { available, online } = usePlacesAvailable();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  /** `undefined`: the first station (while typing); `null`: none (the caret keys); a key: that row. */
  const [activeKey, setActiveKey] = useState<string | null | undefined>();
  /** True from the first keystroke until a pick, a clear or Browse all: only typed text is searched. */
  const [typed, setTyped] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const place = usePlaceChoice({ service, onPlace, onPlaceFailure });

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

  function settle(next: string): void {
    setText(next);
    setTyped(false);
    setBrowsing(false);
    setOpen(false);
    setActiveKey(null);
  }

  function chooseRow(row: Row, source: "keyboard" | "pointer"): void {
    if (row.kind === "station") {
      place.cancel();
      settle(row.match.station.name);
      addRecent(row.match.station.id);
      onStation(row.match.station, source);
    } else {
      settle(row.suggestion.name);
      place.choose(row.suggestion, source);
    }
  }

  function onChange(event: ChangeEvent<HTMLInputElement>): void {
    // New text (typed, pasted, dictated, autofilled) ends any hold: the list must follow the text.
    hold.release();
    place.cancel();
    setText(event.target.value);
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
          place.cancel();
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

  /** Empties the field: `browse` lists every station (Browse all), else the recents show (planning#308). */
  function reset(browse: boolean): void {
    place.cancel();
    setText("");
    setTyped(false);
    setBrowsing(browse);
    setOpen(true);
    setActiveKey(browse ? undefined : null);
    if (browse) onEngage();
    input.current?.focus();
  }

  function onFocus(): void {
    hold.cancelClose();
    // planning#308: the focused empty field shows the recents, with room for them, as typing does.
    if (recent) {
      setOpen(true);
      if (stationMatches.length > 0) onEngage();
    }
    // The first focus of the search field loads Google if the map has not already (planning#353); idempotent. Offline it asks
    // nothing, so nothing loads without an interaction made online (planning#197 AC7).
    if (online) load();
  }

  function onBlur(): void {
    if (hold.isPressed()) {
      hold.closeWhenReleased();
      return;
    }
    setOpen(false);
    setActiveKey(null);
    // Leaving ends Browse all: a later focus shows the recents again (planning#308).
    setBrowsing(false);
  }

  return {
    text,
    shown,
    expanded,
    activeRow: activeIn(rows),
    status: statusText({ ...shown, expanded, searching, browsing }),
    chooseRow,
    onChange,
    onKeyDown,
    onFocus,
    onBlur,
    clear: () => reset(false),
    browseAll: () => reset(true),
    abandon: suggestions.abandon,
  };
}
