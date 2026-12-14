import { findFare } from "@metro/core";
import type { FareTable, StationId } from "@metro/core";

/** `fare-map.css` shades fares in bands 1 (the lowest fare) to 9 (the highest); band 0 is the same station. */
const TOP_BAND = 9;

/** One cell of the fare map: the same station (not a fare), a fare in taka, or no fare (a gap or a zero). */
export type FareCell =
  | { readonly kind: "same" }
  | { readonly kind: "fare"; readonly amount: number }
  | { readonly kind: "none" };

/** The lowest and the highest fare of the map, read from the table. */
export interface FareRange {
  readonly low: number;
  readonly high: number;
}

/** The cell for a trip. A fare is never zero: a zero or a gap is no fare, as on the ticket. */
export function fareCell(fares: FareTable, from: StationId, to: StationId): FareCell {
  if (from === to) return { kind: "same" };
  const quote = findFare(fares, from, to);
  return quote.kind === "fare" && quote.fare.amount > 0
    ? { kind: "fare", amount: quote.fare.amount }
    : { kind: "none" };
}

/** The lowest and highest fare among the cells, or `null` when no cell has a fare. */
export function fareRange(cells: readonly FareCell[]): FareRange | null {
  const amounts = cells.flatMap((cell) => (cell.kind === "fare" ? [cell.amount] : []));
  return amounts.length === 0 ? null : { low: Math.min(...amounts), high: Math.max(...amounts) };
}

/**
 * The band of a fare, spread evenly from the lowest fare (band 1) to the highest (band 9). The real table runs
 * from 20 to 100 taka in steps of 10, so each fare gets a band of its own. One fare alone is band 1.
 */
export function bandOf(amount: number, { low, high }: FareRange): number {
  if (high === low) return 1;
  return 1 + Math.round(((amount - low) / (high - low)) * (TOP_BAND - 1));
}

/** The `data-band` of a cell: `0` for the same station, the fare's band, or none at all for no fare. */
export function cellBand(cell: FareCell, range: FareRange | null): string | undefined {
  if (cell.kind === "same") return "0";
  if (cell.kind === "none" || range === null) return undefined;
  return String(bandOf(cell.amount, range));
}
