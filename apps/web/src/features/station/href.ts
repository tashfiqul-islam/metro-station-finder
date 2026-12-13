import type { StationId } from "@metro/core";

/** In-app URLs Station detail links to. Only station ids ever reach them (ADR-0009, ADR-0028). */
export const stationHref = (id: StationId): string => `/station?station=${id}`;

/** Route and fare with one end or both set; the screen there keeps an end the URL leaves out. */
export function fareHref(ends: { readonly from?: StationId; readonly to?: StationId }): string {
  const query = new URLSearchParams();
  if (ends.from !== undefined) query.set("from", ends.from);
  if (ends.to !== undefined) query.set("to", ends.to);
  return `/fare?${query.toString()}`;
}
