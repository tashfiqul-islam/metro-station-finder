import type { FareTable } from "../fares/fare-matrix.ts";
import type { Station } from "./station.ts";

export interface StationDataset {
  readonly version: string;
  readonly source: string;
  readonly stations: readonly Station[];
  readonly fares: FareTable;
}

export type DatasetValidation =
  | { readonly ok: true }
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * A label as search and the API's station-page redirect compare it, without case, spaces, `_` or `-`: two labels
 * equal in this form would send a rider to whichever station is listed first.
 */
const fold = (label: string): string => label.toLowerCase().replaceAll(/[\s_-]/gu, "");

/** Checks dataset invariants and reports every problem found; never throws. */
export function validateDataset(dataset: StationDataset): DatasetValidation {
  const problems: string[] = [];
  const { stations, fares } = dataset;

  const ids = new Set<string>();
  for (const { id } of stations) {
    if (ids.has(id)) problems.push(`duplicate station id: ${id}`);
    ids.add(id);
  }

  const labels = new Set<string>();
  for (const station of stations) {
    const { bn } = station;
    // Search compares NFC text, so a stored name in another form would never match what a rider types.
    if (bn !== undefined && (bn !== bn.normalize("NFC") || !/^[\p{Script=Bengali}\s-]+$/u.test(bn)))
      problems.push(`Bangla name is not NFC Bangla text: ${station.id}`);
    const own = new Map<string, string>();
    // The id too: the station-page redirect matches ids, so no other station's label may fold equal to it.
    for (const label of [
      station.name,
      ...station.aliases,
      ...(bn === undefined ? [] : [bn]),
      station.id,
    ])
      if (!own.has(fold(label))) own.set(fold(label), label);
    for (const [folded, label] of own) {
      if (labels.has(folded)) problems.push(`duplicate label: ${label}`);
      labels.add(folded);
    }
  }

  if (
    fares.order.length !== stations.length ||
    fares.order.some((id, index) => id !== stations[index]?.id)
  )
    problems.push("fare order does not equal the station id list in order");

  const size = fares.order.length;
  if (fares.amounts.length !== size || fares.amounts.some((row) => row.length !== size))
    problems.push(`fare matrix is not square ${size}x${size}`);
  else
    fares.amounts.forEach((row, i) =>
      row.forEach((amount, j) => {
        if (!Number.isFinite(amount) || amount < 0)
          problems.push(`invalid fare cell [${i}][${j}]: ${amount}`);
        else if (i === j && amount !== 0) problems.push(`non-zero diagonal [${i}][${j}]`);
      }),
    );

  return problems.length ? { ok: false, problems } : { ok: true };
}
