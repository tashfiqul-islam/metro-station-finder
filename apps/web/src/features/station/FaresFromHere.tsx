import { cardFare, createFare, datasetProvenance, findFare } from "@metro/core";
import type { FareTable, Station } from "@metro/core";
import type { ReactElement } from "react";

import { Link } from "../../navigation";
import { Price } from "../../ui/Price";
import { fareCopy } from "../fare/copy";
import { copy } from "../nearest-station/copy";
import { formatIsoDate } from "../nearest-station/format";
import { stationCopy } from "./copy";
import { fareHref } from "./href";

/**
 * "Fares from here" (handoff `screens/station.*`): one row per other station in line order, its name, a bar as long
 * as the fare (`data-fare`, drawn by `station.css`) and the fare, each row a link to Route and fare with both ends
 * set, its MRT or Rapid Pass fare under the fare (planning#361); then the fare source line. A pair with no known fare is left out, as `fareRange` leaves it out: never a zero, never a guess.
 */
export function FaresFromHere({
  station,
  stations,
  fares,
}: {
  readonly station: Station;
  readonly stations: readonly Station[];
  readonly fares: FareTable;
}): ReactElement {
  const rows = stations.flatMap((other) => {
    if (other.id === station.id) return [];
    const quote = findFare(fares, station.id, other.id);
    return quote.kind === "fare" && quote.fare.amount > 0
      ? [{ other, amount: quote.fare.amount }]
      : [];
  });
  return (
    <section className="along" aria-labelledby="station-fares">
      <h2 className="eyebrow" id="station-fares">
        {stationCopy.faresFromHere}
      </h2>
      <div className="fares">
        {rows.map(({ other, amount }) => (
          <Link
            key={other.id}
            className="fares__row"
            href={fareHref({ from: station.id, to: other.id })}
          >
            <span className="fares__name">{other.name}</span>
            <span className="fares__bar" data-fare={amount} aria-hidden="true" />
            <span className="fares__value">
              <Price amount={amount} />{" "}
              <span className="fares__card">
                <span className="visually-hidden">{fareCopy.card} </span>
                <Price amount={cardFare(createFare(amount)).amount} />
              </span>
            </span>
          </Link>
        ))}
      </div>
      <p className="footnote">
        {stationCopy.cardLegend}{" "}
        {copy.faresAsOf(
          formatIsoDate(datasetProvenance.fares.noticeDate),
          formatIsoDate(datasetProvenance.fares.officialTableRetrieved),
        )}
      </p>
    </section>
  );
}
