import type { FareTable, Station } from "@metro/core";
import { useMemo, useState } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, ReactElement } from "react";

import { Price } from "../../ui/Price";
import { CardFare } from "./CardFare";
import { fareCopy } from "./copy";
import { cellBand, fareCell, fareRange } from "./fare-bands";
import { stationAt } from "./scrub";

interface FareMapProps {
  /** The line in order: rows are From, columns To. */
  readonly stations: readonly Station[];
  readonly fares: FareTable;
  readonly from: Station | null;
  readonly to: Station | null;
  /** Sets the trip (Enter on the active cell, or a click on a cell). */
  readonly onChoose: (from: Station, to: Station) => void;
}

/** The arrow keys' moves, as row and column steps. */
const STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};

/** The index of the cell an event landed on, or -1 for the grid's own gaps. */
function cellOf(event: MouseEvent<HTMLDivElement> | PointerEvent<HTMLDivElement>): number {
  return Array.prototype.indexOf.call(event.currentTarget.children, event.target);
}

/**
 * The fare map (handoff `interactions.md`, Route and fare: Fare map): every trip of the line as one cell, shaded in
 * bands by its fare from core `findFare`. The grid is one `role="application"` tab stop; the arrows move the active
 * cell and the reading above it (a polite live region) names the trip, its fare and its card fare; Enter, or a click,
 * sets the trip. Hovering a cell reads it too. A same-station cell is not a fare; a gap has no band, never a zero.
 */
export function FareMap({ stations, fares, from, to, onChoose }: FareMapProps): ReactElement {
  const count = stations.length;
  // 256 fare lookups: once per line and table, not on every move of the active cell.
  const { cells, range } = useMemo(() => {
    const all = stations.flatMap((row) =>
      stations.map((column) => ({
        key: `${row.id}-${column.id}`,
        cell: fareCell(fares, row.id, column.id),
      })),
    );
    return { cells: all, range: fareRange(all.map(({ cell }) => cell)) };
  }, [stations, fares]);
  const trip =
    from === null || to === null ? null : stations.indexOf(from) * count + stations.indexOf(to);
  // The cell the pointer or the arrows last reached; until then the trip, else none: with nothing picked the
  // reading is neutral (planning#348 m6), and the first arrow starts from the whole line.
  const [active, setActive] = useState<number | null>(null);
  const at = active ?? trip;
  const cursor = at ?? count - 1;
  const row = Math.floor(cursor / count);
  const column = cursor % count;
  const rowStation = stationAt(stations, row);
  const columnStation = stationAt(stations, column);
  const reading = at === null ? null : fareCell(fares, rowStation.id, columnStation.id);

  /** Sets the trip of a cell; the same station is no trip, and the trip already set is not set again. */
  function choose(index: number): void {
    if (Math.floor(index / count) === index % count || index === trip) return;
    onChoose(stationAt(stations, Math.floor(index / count)), stationAt(stations, index % count));
  }

  function key(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Enter") {
      event.preventDefault();
      if (at !== null) choose(at);
      return;
    }
    const step = STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const clamp = (value: number) => Math.min(count - 1, Math.max(0, value));
    setActive(clamp(row + step[0]) * count + clamp(column + step[1]));
  }

  return (
    <section className="fare-map" aria-labelledby="fare-map">
      <div className="fare-map__head" aria-live="polite">
        <div>
          <p className="eyebrow" id="fare-map">
            {fareCopy.fareMap}
          </p>
          <p className="fare-map__read">
            {reading === null
              ? fareCopy.fareMapPrompt
              : fareCopy.trip(rowStation.name, columnStation.name)}
          </p>
          {/* The card fare, as the ticket on the same screen shows it (planning#363). Any other reading keeps the
              line's space with a silent placeholder, so the head never changes height (planning#364). */}
          {reading?.kind === "fare" ? (
            <CardFare range={{ cheapest: reading.amount, dearest: reading.amount }} />
          ) : (
            <p className="fare-card" aria-hidden="true">
              {"\u00a0"}
            </p>
          )}
        </div>
        {reading === null ? null : (
          <span className="fare-map__value" data-none={reading.kind === "fare" ? undefined : ""}>
            {reading.kind === "fare" ? (
              <Price amount={reading.amount} />
            ) : reading.kind === "same" ? (
              fareCopy.sameStation
            ) : (
              fareCopy.noFareShort
            )}
          </span>
        )}
      </div>
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- role="application": a custom 2-D grid widget that takes the arrows and Enter (handoff) */}
      <div
        className="fare-map__grid"
        role="application"
        aria-roledescription={fareCopy.fareTable}
        aria-label={fareCopy.fareMapLabel}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the grid is one tab stop, as the map's application is
        tabIndex={0}
        onKeyDown={key}
        // The whole grid in view while it has the keys: Firefox leaves a partly visible focus target where it is.
        onFocus={(event) => event.currentTarget.scrollIntoView({ block: "nearest" })}
        onPointerMove={(event) => {
          const index = cellOf(event);
          if (index >= 0 && index !== active) setActive(index);
        }}
        onClick={(event) => {
          const index = cellOf(event);
          if (index < 0) return;
          setActive(index);
          choose(index);
        }}
      >
        {cells.map(({ key: id, cell }, index) => (
          <span
            key={id}
            className="fare-map__cell"
            data-band={cellBand(cell, range)}
            data-active={index === at ? "" : undefined}
            data-selected={index === trip ? "" : undefined}
          />
        ))}
      </div>
      <div className="fare-map__legend">
        <span>{fareCopy.legend}</span>
        {range === null ? null : (
          <span className="fare-map__scale">
            <Price amount={range.low} />
            {[1, 3, 5, 7, 9].map((band) => (
              <span key={band} className="fare-map__swatch" data-band={band} />
            ))}
            <Price amount={range.high} />
          </span>
        )}
      </div>
    </section>
  );
}
