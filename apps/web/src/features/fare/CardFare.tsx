import { cardFare, createFare } from "@metro/core";
import type { ReactElement } from "react";

import { FareRangeText } from "../station-picker/FareRangeText";
import type { FareRange } from "../station-picker/station-facts";
import { fareCopy } from "./copy";

/** A single fare or a range as the MRT Pass or Rapid Pass pays it (core `cardFare`, 10% off). */
function cardRange({ cheapest, dearest }: FareRange): FareRange {
  return {
    cheapest: cardFare(createFare(cheapest)).amount,
    dearest: cardFare(createFare(dearest)).amount,
  };
}

/**
 * The card fare as a second line under a single fare or a fare range (planning#361): "With MRT or Rapid Pass ৳63"
 * to the eye and "With MRT or Rapid Pass 63 taka" to a screen reader, through `FareRangeText`.
 */
export function CardFare({ range }: { readonly range: FareRange }): ReactElement {
  return (
    <p className="fare-card">
      {fareCopy.card} <FareRangeText range={cardRange(range)} />
    </p>
  );
}
