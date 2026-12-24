/** All copy of the line map (fixed, English only). */
export const mapCopy = {
  /** The landmark that holds the map, so no page content sits outside a landmark. */
  region: "Line map",
  controls: "Map controls",
  zoomIn: "Zoom in",
  zoomOut: "Zoom out",
  fit: "Show whole line",
  /** The same button in the directions view (planning#355): it frames the route again. */
  fitRoute: "Show the route",
  /** planning#353: on Data Saver or a 2G connection the Google map waits for this button (or a map interaction). */
  showGoogleMap: "Show Google map",
  /** The keys the focused map takes (ARIA key shortcuts syntax). */
  shortcuts: "ArrowUp ArrowDown ArrowLeft ArrowRight Plus Minus 0",
  title: "Schematic map of MRT Line 6",
  listLabel: "Stations on MRT Line 6, north to south",
  highlightedSuffix: ", highlighted",
  /** The map's own failure region (a render error, METRO-112). */
  failed: "The line map could not be shown. The rest of the page still works.",
  reload: "Reload the page",
  /** The `desc` of the svg: the current state in one sentence per fact, ending with where the full list is. */
  describe: (parts: {
    readonly stations: number;
    readonly first: string;
    readonly last: string;
    readonly highlighted: readonly string[];
    readonly position: boolean;
    readonly place: boolean;
    readonly walk: boolean;
    /** planning#355: only the route and its two ends are drawn. */
    readonly directions?: boolean;
    /** The drawn route is a car route. */
    readonly drive?: boolean;
    readonly trip: { readonly from: string; readonly to: string } | null;
  }): string => {
    const sentences = [
      parts.directions === true
        ? "Only the route and its two ends are shown."
        : `All ${parts.stations} stations from ${parts.first} to ${parts.last}.`,
    ];
    if (parts.highlighted.length > 0) {
      sentences.push(`Highlighted: ${parts.highlighted.join(", ")}.`);
    }
    if (parts.position) sentences.push("Your position is shown.");
    if (parts.place) sentences.push("The place you chose is shown.");
    if (parts.walk) {
      sentences.push(
        parts.drive === true ? "A solid car route is drawn." : "A dashed walking path is drawn.",
      );
    }
    if (parts.trip !== null) sentences.push(`Trip from ${parts.trip.from} to ${parts.trip.to}.`);
    sentences.push("The station list after the map names every station as text.");
    return sentences.join(" ");
  },
} as const;
