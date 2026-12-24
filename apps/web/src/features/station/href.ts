import type { StationId } from "@metro/core";

/** A station's own page. Only station ids ever reach these URLs. */
export const stationHref = (id: StationId): string => `/station/${id}`;

/**
 * Route and fare with one end or both set; the screen there keeps an end the URL leaves out. Two different ends have a
 * prerendered page of their own; the same station twice has none and keeps the query form.
 */
export function fareHref(ends: { readonly from?: StationId; readonly to?: StationId }): string {
  if (ends.from !== undefined && ends.to !== undefined && ends.from !== ends.to)
    return `/fare/${ends.from}/${ends.to}`;
  const query = new URLSearchParams();
  if (ends.from !== undefined) query.set("from", ends.from);
  if (ends.to !== undefined) query.set("to", ends.to);
  return `/fare?${query.toString()}`;
}
