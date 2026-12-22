import type { Station } from "@metro/core";
import type { ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { chevronRight } from "../../icons/shapes/chevron-right";
import { mapPin } from "../../icons/shapes/map-pin";
import { splitName } from "../../stations/match";
import { stopLabel } from "../station-picker/station-facts";
import { searchCopy } from "./copy";
import type { Row } from "./model";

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

interface SearchOptionProps {
  readonly row: Row;
  readonly id: string;
  readonly active: boolean;
  /** Every station, for the stop number and the count. */
  readonly stations: readonly Station[];
  readonly onChoose: (row: Row, source: "keyboard" | "pointer") => void;
}

/** One option of the search listbox: a station with its roundel, or a place with its pin. */
export function SearchOption({
  row,
  id,
  active,
  stations,
  onChoose,
}: SearchOptionProps): ReactElement {
  const shell = (children: ReactElement): ReactElement => (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/interactive-supports-focus -- ARIA combobox option: focus stays on the input, keys are handled there (aria-activedescendant)
    <div
      id={id}
      className="option"
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a native option cannot hold the roundel and the two-line text
      role="option"
      aria-selected={active}
      // detail 0 is a virtual click (screen reader, switch, voice): those users keep the ring.
      onClick={(event) => onChoose(row, event.detail === 0 ? "keyboard" : "pointer")}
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
        {suggestion.detail === "" ? null : <span className="option__sub">{suggestion.detail}</span>}
      </span>
    </>,
  );
}
