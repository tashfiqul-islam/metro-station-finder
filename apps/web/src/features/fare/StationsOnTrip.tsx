import type { Station } from "@metro/core";
import { useRef, useState } from "react";
import type { ReactElement } from "react";

import { Link } from "../../navigation";
import { mounted } from "../../shell/mounted";
import { fareCopy } from "./copy";

/** How many stations show at each end of a folded list. */
const EDGE = 2;

function Item({ station, end }: { readonly station: Station; readonly end: boolean }) {
  return (
    <li className={end ? "along__item along__item--end" : "along__item"}>
      <span className="along__rail" aria-hidden="true">
        <span className="along__dot" />
      </span>
      <Link className="along__name" href={`/station?station=${station.id}`}>
        {station.name}
      </Link>
    </li>
  );
}

/**
 * "Stations on this trip" (handoff `screens/route-fare`): the stations in travel order. A trip of more than four
 * shows the first two, a "Show N more" button and the last two; the button unfolds the list and focus moves to it,
 * so it is not lost with the button. Each name links to its Station detail (planning#194).
 */
export function StationsOnTrip({ trip }: { readonly trip: readonly Station[] }): ReactElement {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const folded = !open && trip.length > EDGE * 2;
  const last = trip.length - 1;
  const item = (station: Station, index: number) => (
    <Item key={station.id} station={station} end={index === 0 || index === last} />
  );
  return (
    <section className="along" aria-labelledby="fare-along">
      <h2 className="section-label" id="fare-along">
        {fareCopy.along}
      </h2>
      <ol className="along__list" ref={list} tabIndex={-1}>
        {folded ? (
          <>
            {trip.slice(0, EDGE).map(item)}
            <li className="along__item along__item--more">
              <span className="along__rail" aria-hidden="true" />
              <button
                type="button"
                className="btn btn--quiet btn--sm"
                onClick={() => {
                  setOpen(true);
                  mounted(list).focus();
                }}
              >
                {fareCopy.showMore(trip.length - EDGE * 2)}
              </button>
            </li>
            {trip.slice(-EDGE).map((station, index) => item(station, last - EDGE + 1 + index))}
          </>
        ) : (
          trip.map(item)
        )}
      </ol>
    </section>
  );
}
