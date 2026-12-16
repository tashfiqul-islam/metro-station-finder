import type { StationId } from "@metro/core";

/**
 * In-app URLs Station detail links to. Only station ids ever reach them (ADR-0009, ADR-0028). A station has a page of
 * its own, prerendered at build time (planning#305); every in-app link to a station uses it.
 */
export const stationHref = (id: StationId): string => `/station/${id}`;

/**
 * Route and fare with one end or both set; the screen there keeps an end the URL leaves out. Two different ends: the
 * pair's own page, prerendered at build time (planning#306). The same station twice has no page and keeps the query
 * form (planning#304).
 */
export function fareHref(ends: { readonly from?: StationId; readonly to?: StationId }): string {
  if (ends.from !== undefined && ends.to !== undefined && ends.from !== ends.to)
    return `/fare/${ends.from}/${ends.to}`;
  const query = new URLSearchParams();
  if (ends.from !== undefined) query.set("from", ends.from);
  if (ends.to !== undefined) query.set("to", ends.to);
  return `/fare?${query.toString()}`;
}
