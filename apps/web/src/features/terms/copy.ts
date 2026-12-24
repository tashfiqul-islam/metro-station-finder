/**
 * All fixed text of the Terms and privacy screen (planning#356, English only, for riders in Dhaka). Each statement is
 * a fact of the code or an ADR: what goes to Google (ADR-0009; Google's map loads on open only on Nearby, the one
 * route with `mapLoadsGoogle`, and waits for the visitor under Data Saver or 2G, planning#353; Fare, Line, Station,
 * Settings and this page draw our own map and never load Google), the speed reports (ADR-0019), what the browser keeps
 * (`storage.ts`; the offline worker of ADR-0024 skips its copy under Save-Data), the data sources (`datasetProvenance` in core). The
 * Google Maps section is the notice of Google Maps Platform Terms §3.2.2(a)(i). No legal claim beyond these facts.
 */

/** One bullet: a bold lead-in label, then plain text. */
export interface TermsPoint {
  readonly label: string;
  readonly text: string;
}

/** One section of the page. `id` is its h2's id, which names the section. */
export interface TermsSection {
  readonly id: string;
  readonly title: string;
  /** The one-line "In short" lead; left out when the section is already one line. */
  readonly short?: string;
  readonly points?: readonly TermsPoint[];
}

/** Types a section list without widening the rest of the copy. */
const sections = (list: readonly TermsSection[]): readonly TermsSection[] => list;

export const termsCopy = {
  heading: "Terms and privacy",
  dek: "What the app does with your data, and the terms for using it. Plain words, no small print.",
  // Bump with every change to this page (section "Changes to this page" says so).
  updated: "Updated 24 December 2026 · 2 min read",
  factsLabel: "Key facts",
  facts: [
    "Free, no accounts",
    "No cookies of ours",
    "Your position never reaches our server",
    "Dhaka only",
  ],
  back: "Back",
  shortLabel: "In short:",
  // planning#368: the disclosure under a section's "In short" line; its section's title follows for screen readers.
  details: "Details",
  privacyLabel: "Privacy",
  termsLabel: "Terms",
  privacy: sections([
    {
      id: "terms-google",
      title: "What goes to Google",
      short: "Google sees what it needs to draw the map, suggest places and plan the walk.",
      points: [
        {
          label: "The map.",
          text: "The map loads from Google when you open Nearby (with Data Saver on or on a slow connection, only when you search, move the map or ask for it), so Google receives your IP address and the address of this site.",
        },
        {
          label: "Search.",
          text: "What you type goes to Google to suggest places. The place you choose goes to Google to find where it is.",
        },
        {
          label: "Routes.",
          text: "Your position, or the place you chose, goes to Google to work out the walking or car route between it and the station.",
        },
        {
          label: "Directions.",
          text: "When you press it, Google Maps opens with the station and, if you searched for a place, the name, address line and Google place ID of that place. Your position is never in the link.",
        },
      ],
    },
    {
      id: "terms-server",
      title: "What reaches our server",
      short: "Never your position or the place you choose.",
      points: [
        {
          label: "Speed measurements.",
          text: "After a page loads, the app sends our server how fast the page drew, how quickly it answered a tap and how much the page moved while loading. They hold no position, place or page address.",
        },
        { label: "Logs.", text: "Our logs keep no IP address." },
        {
          label: "Hosting.",
          text: "Cloudflare runs our server and serves the app, so it receives your IP address to answer each request.",
        },
      ],
    },
    {
      id: "terms-device",
      title: "On your device",
      short: "No cookies of ours and no accounts. A few choices stay in this browser.",
      points: [
        { label: "Cookies.", text: "The app sets none." },
        {
          label: "Saved choices.",
          text: "Your theme, your walking pace and your recent stations. Recent stations are stations of the line only, never a place you searched.",
        },
        {
          label: "App files.",
          text: "The app usually keeps a copy of its own files, so it still opens without a connection.",
        },
        {
          label: "Removing them.",
          text: "Clear recent stations in Settings, or clear this site’s data in your browser to remove everything.",
        },
      ],
    },
  ]),
  terms: sections([
    {
      id: "terms-about",
      title: "What the app is",
      short: "A free guide to Dhaka MRT Line 6.",
      points: [
        {
          label: "What it does.",
          text: "It finds the nearest Line 6 station, the walk to it and the fare.",
        },
        {
          label: "Where it works.",
          text: "Place search covers Dhaka city only, where the line runs.",
        },
      ],
    },
    {
      id: "terms-data",
      title: "Fares and stations",
      short: "Check the fare at the station before you travel.",
    },
    {
      id: "terms-warranty",
      title: "No warranty",
      short: "Use it as a guide, not a guarantee.",
      points: [
        {
          label: "As is.",
          text: "The app is provided as is, without warranty of any kind.",
        },
        {
          label: "Estimates.",
          text: "Walking routes and times come from Google and are estimates.",
        },
      ],
    },
    { id: "terms-maps", title: "Google Maps" },
    {
      id: "terms-changes",
      title: "Changes to this page",
      short: "When this page changes, the date at the top changes too.",
    },
    { id: "terms-contact", title: "Contact" },
  ]),
  // Fares and stations (`datasetProvenance`): the dates are formatted from the dataset, never typed here.
  faresLabel: "Fares.",
  fares: (notice: string, checked: string): string =>
    `From the DTCA fare notice dated ${notice}, last checked against the official table on ${checked}.`,
  stationsLabel: "Station positions.",
  stationsBefore: "From",
  stationsOsm: "OpenStreetMap contributors",
  stationsAfter: "and Wikidata.",
  changeLabel: "Changes.",
  change: "Fares and services can change. The notice at the station is the final word.",
  // Google Maps Platform Terms §3.2.2(a)(i), in its own words.
  mapsIncludes: "This app includes Google Maps features and content.",
  mapsSubjectTo: "Your use of Google Maps features and content is subject to the",
  mapsTerms: "Google Maps End User Additional Terms of Service",
  mapsAnd: "and the",
  mapsPrivacy: "Google Privacy Policy",
  contactBefore: "Questions or problems: open an issue on",
  contactLink: "GitHub",
} as const;

/** The pages this one links: the two documents of the Google Maps notice, the map data licence and the tracker. */
export const termsLinks = {
  googleTerms: "https://maps.google.com/help/terms_maps/",
  googlePrivacy: "https://policies.google.com/privacy",
  osm: "https://www.openstreetmap.org/copyright",
  issues: "https://github.com/tashfiqul-islam/metro-station-finder/issues",
} as const;
