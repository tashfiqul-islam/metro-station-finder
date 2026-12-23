import type { ReactElement } from "react";

import { Price } from "../../ui/Price";
import { pickerCopy } from "./copy";
import type { FareRange } from "./station-facts";

/**
 * A fare range as the pages show it: "৳20–৳80" to the eye and "20 taka to 80 taka" to a screen reader, or one
 * price when the cheapest and the dearest are the same. Shared by the picked-station ticket (METRO-112) and the
 * location result (METRO-113), so both read alike. The visible range is one element, so neither `Price`'s space nor
 * a flex gap of the parent can open a space around the dash (planning#348 c2).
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
