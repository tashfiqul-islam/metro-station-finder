import { createFare } from "./fare.ts";
import type { Fare } from "./fare.ts";

/**
 * The fare paid with an MRT Pass or Rapid Pass: 10% off the single-journey fare. Sources: the DTCA notice of 8
 * September 2022, clause (gha), 10% off when paying by smart card (evidence S3); the DMTCL Fare Collection Guidelines,
 * sections 2a and 5b, 10% off with the MRT Pass (evidence S4); the DTCA Rapid Pass site, 10% off every metro rail
 * journey with Rapid Pass (evidence S21, rapidpass.com.bd, read 2026-12-23). Every official fare is a multiple of 10
 * taka, so the result is a whole taka; anything else is a data error and throws rather than round.
 */
export function cardFare(fare: Fare): Fare {
  // Integer arithmetic: `70 * 0.9` is 63.00000000000001 in floating point, `70 * 9 / 10` is 63.
  const amount = (fare.amount * 9) / 10;
  if (!Number.isInteger(amount))
    throw new RangeError("Card fare must be a whole taka; the fare is not a multiple of 10");
  return createFare(amount);
}

/**
 * The fare for a senior citizen (65 or over) or a passenger with a disability: 25% off the single-journey fare,
 * rounded to a multiple of 5 taka, with an exact half rounded down. Source: the DMTCL concession fare table
 * signed 25.05.2026 (evidence S5), note 2: below half of 5 rounds down, above half rounds up, and its examples
 * round every exact half down (22.5 to 20, 37.5 to 35, 52.5 to 50, 67.5 to 65). Sold at the ticket office only
 * (note 1).
 */
export function concessionFare(fare: Fare): Fare {
  const quarterOff = (fare.amount * 3) / 4;
  // The table's rule as written: a remainder above half of 5 rounds up, half or below rounds down.
  const remainder = quarterOff % 5;
  return createFare(quarterOff - remainder + (remainder > 2.5 ? 5 : 0));
}
