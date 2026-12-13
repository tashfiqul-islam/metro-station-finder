import type { Station } from "@metro/core";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { search } from "../../icons/shapes/search";
import { mounted } from "../../shell/mounted";
import { revealOption } from "../../ui/reveal-option";
import { matchStations, splitName } from "../station-picker/match";
import { stopLabel } from "../station-picker/station-facts";
import { fareCopy } from "./copy";

interface StationPickerProps {
  /** "From" or "To": names the field. */
  readonly label: string;
  readonly stations: readonly Station[];
  readonly onChoose: (station: Station) => void;
  /** Escape: closes the picker and returns focus to the end button. */
  readonly onClose: () => void;
}

/**
 * The station-only picker of Route and fare (handoff `interactions.md`, Route and fare: "the search field in
 * station-only mode"): an editable WAI-ARIA combobox over the line's stations, matched by the pure `matchStations`.
 * No places and no Google. Focus is in the field on open and stays there (`aria-activedescendant`); ArrowDown and
 * ArrowUp move, wrap and scroll the active option into the list; Enter or a click chooses, Escape closes. Leaving the
 * field does not close it: dismissing a phone keyboard blurs the field.
 */
export function StationPicker({
  label,
  stations,
  onChoose,
  onClose,
}: StationPickerProps): ReactElement {
  const base = useId();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const matches = matchStations(stations, text);
  const chosen = matches[active];

  useEffect(() => {
    mounted(input).focus();
  }, []);

  const optionId = (station: Station): string => `${base}-${station.id}`;
  const activeId = chosen === undefined ? undefined : optionId(chosen.station);
  useEffect(() => {
    if (activeId !== undefined) revealOption(activeId);
  }, [activeId]);

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    const count = matches.length;
    if (event.key === "Escape") onClose();
    else if (event.key === "Enter") {
      if (chosen !== undefined) onChoose(chosen.station);
    } else if (count > 0 && event.key === "ArrowDown") setActive((active + 1) % count);
    else if (count > 0 && event.key === "ArrowUp") setActive((active - 1 + count) % count);
    else return;
    event.preventDefault();
  }

  const listId = `${base}-list`;
  return (
    <div className="search-block">
      <label className="visually-hidden" htmlFor={`${base}-input`}>
        {fareCopy.pickerLabel(label)}
      </label>
      <div className="search" data-filled={text === "" ? undefined : ""}>
        <span className="search__lead" aria-hidden="true">
          <Icon icon={search} size={18} />
        </span>
        <input
          ref={input}
          id={`${base}-input`}
          className="search__input"
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={listId}
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          placeholder={fareCopy.pickerPlaceholder}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      <div
        className="listbox"
        id={listId}
        // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- ARIA combobox popup: a native select cannot hold the roundel and the two-line option
        role="listbox"
        tabIndex={-1}
        aria-label={fareCopy.listLabel}
        // The field keeps focus: a press on an option or on the scrollbar must not blur it.
        onMouseDown={(event) => event.preventDefault()}
      >
        {matches.map(({ station, range }, index) => {
          const position = stations.indexOf(station) + 1;
          const [before, hit, after] = splitName(station.name, range);
          return (
            // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- ARIA combobox option: focus stays on the input, keys are handled there (aria-activedescendant)
            <div
              key={station.id}
              id={optionId(station)}
              className="option"
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native option cannot hold the roundel and the two-line text
              role="option"
              aria-selected={index === active}
              onClick={() => onChoose(station)}
            >
              <span className="roundel roundel--md" data-stop={position} aria-hidden="true">
                {stopLabel(position)}
              </span>
              <span className="option__text">
                <span className="option__name">
                  {before}
                  {hit === "" ? null : <span className="option__match">{hit}</span>}
                  {after}
                </span>
                <span className="option__sub">{fareCopy.stop(position, stations.length)}</span>
              </span>
            </div>
          );
        })}
      </div>
      {/* Always mounted, so the text is announced when a query stops matching. */}
      <output>{matches.length === 0 ? fareCopy.noMatch : ""}</output>
    </div>
  );
}
