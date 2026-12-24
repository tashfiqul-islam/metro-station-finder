import type { ReactElement } from "react";

import { Price } from "../../ui/Price";
import { pickerCopy } from "./copy";
import type { FareRange } from "./station-facts";

/**
 * A fare range: "৳20–৳80" to the eye and "20 taka to 80 taka" to a screen reader, or one price when both ends are the
 * same. The visible range is one element, so no parent's flex gap can open a space around the dash.
 */
export function FareRangeText({ range }: { readonly range: FareRange }): ReactElement {
  if (range.dearest === range.cheapest) return <Price amount={range.cheapest} />;
  return (
    <>
      <span aria-hidden="true">
        ৳{range.cheapest}–৳{range.dearest}
      </span>
      <span className="visually-hidden">
        {range.cheapest} taka{pickerCopy.fareTo}
        {range.dearest} taka
      </span>
    </>
  );
}
