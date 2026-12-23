import { concessionFare, createFare, datasetProvenance } from "@metro/core";
import type { Station } from "@metro/core";
import type { ReactElement } from "react";

import { Icon } from "../../icons/Icon";
import { arrowRight } from "../../icons/shapes/arrow-right";
import { ticket } from "../../icons/shapes/ticket";
import { Price } from "../../ui/Price";
import { copy as nearestCopy } from "../nearest-station/copy";
import { formatIsoDate } from "../nearest-station/format";
import { stopLabel } from "../station-picker/station-facts";
import { CardFare } from "./CardFare";
import { fareCopy } from "./copy";

interface TicketProps {
  /** The line in order, so the ends get their stop numbers and the trip its terminus. */
  readonly stations: readonly Station[];
  readonly from: Station;
  readonly to: Station;
  /** The single-journey fare in taka, from core `findFare`; never zero. */
  readonly amount: number;
}

function End({
  station,
  label,
  position,
  to = false,
}: {
  readonly station: Station;
  readonly label: string;
  readonly position: number;
  readonly to?: boolean;
}) {
  const roundel = (
    <span className="roundel roundel--sm" data-stop={position} aria-hidden="true">
      {stopLabel(position)}
    </span>
  );
  return (
    <span className={to ? "ticket__end ticket__end--to" : "ticket__end"}>
      {to ? null : roundel}
      <span className="ticket__end-text">
        <span className="ticket__end-label">{label}</span>
        <span className="ticket__end-name">{station.name}</span>
      </span>
      {to ? roundel : null}
    </span>
  );
}

/**
 * The single-journey fare ticket (handoff `screens/route-fare`, Fare ticket): the chip, the stop count, the fare
 * with `Price`, both ends with their roundels, the terminus the train runs towards and the fare-source line on the
 * stub, built from `datasetProvenance.fares`. Under the fare, the MRT or Rapid Pass fare and the senior and
 * disability concession with its price, from core `cardFare` and `concessionFare` (planning#361).
 */
export function Ticket({ stations, from, to, amount }: TicketProps): ReactElement {
  const a = stations.indexOf(from);
  const b = stations.indexOf(to);
  // The end of the line the train runs towards; a one-item slice reads its name without an "undefined" case.
  const terminus = (b > a ? stations.slice(-1) : stations.slice(0, 1))
    .map(({ name }) => name)
    .join("");
  return (
    <section className="ticket" aria-labelledby="fare-ticket">
      <div className="ticket__top">
        <div className="ticket__row">
          <span className="ticket__chip" id="fare-ticket">
            <Icon icon={ticket} size={15} />
            {fareCopy.single}
          </span>
          <span className="ticket__stops">{fareCopy.stops(Math.abs(b - a))}</span>
        </div>
        <p className="ticket__fare">
          <span className="ticket__amount">
            <Price amount={amount} />
          </span>
        </p>
        <CardFare range={{ cheapest: amount, dearest: amount }} />
        <p className="footnote">
          {fareCopy.concession} <Price amount={concessionFare(createFare(amount)).amount} />{" "}
          {fareCopy.concessionWhere}
        </p>
        <div className="ticket__trip">
          <End station={from} label={fareCopy.from} position={a + 1} />
          <span className="ticket__arrow" aria-hidden="true">
            <Icon icon={arrowRight} size={16} />
          </span>
          <End station={to} label={fareCopy.to} position={b + 1} to />
        </div>
        <p className="ticket__toward">{fareCopy.towards(terminus)}</p>
      </div>
      <div className="ticket__stub">
        <span className="ticket__perf" aria-hidden="true" />
        <p className="ticket__note">
          {nearestCopy.faresAsOf(
            formatIsoDate(datasetProvenance.fares.noticeDate),
            formatIsoDate(datasetProvenance.fares.officialTableRetrieved),
          )}
        </p>
      </div>
    </section>
  );
}
