import { stopText } from "../../stations/stop";

/** All user-visible copy of Route and fare (English only; handoff revision 10). Fixed text: never an error message. */
export const fareCopy = {
  eyebrow: "Plan a trip",
  // The tab is "Fare"; the heading and every other mention is "Route and fare" (handoff, Names).
  title: "Route and fare",
  /** The document title of a fare pair's page (planning#348 m4): "Uttara North to Motijheel fare". */
  pairTitle: (from: string, to: string): string => `${from} to ${to} fare`,
  from: "From",
  to: "To",
  choose: "Choose station",
  /** The accessible name of an end button: "From: Farmgate", "To: Choose station". */
  end: (label: string, value: string): string => `${label}: ${value}`,
  swap: "Swap stations",
  originSet: (station: string): string => `Origin set to ${station}`,
  destinationSet: (station: string): string => `Destination set to ${station}`,
  pickerLabel: (label: string): string => `Choose the ${label} station`,
  pickerPlaceholder: "Search a station",
  listLabel: "Stations",
  noMatch: "No station matches that name.",
  /** A link named a station id the line lacks for this end (planning#303, parity R6). */
  unknownEnd: (label: string): string =>
    `The link’s ${label} station isn’t on Line 6. Choose one instead.`,
  stop: stopText,
  single: "Single journey",
  stops: (count: number): string => (count === 1 ? "1 stop" : `${count} stops`),
  towards: (terminus: string): string => `Towards ${terminus}`,
  /** Leads the card fare line, "With MRT or Rapid Pass ৳63" (planning#361). */
  card: "With MRT or Rapid Pass",
  /** Leads the concession note on the ticket, then its price and `concessionWhere` (DMTCL table of 25.05.2026). */
  concession: "Age 65 or over, or with a disability:",
  // No document to show is named: no official DMTCL or DTCA source states one (evidence, planning#363).
  concessionWhere: "at the ticket office (25% off)",
  along: "Stations on this trip",
  showMore: (count: number): string => `Show ${count} more`,
  same: "Same station picked twice. Choose a different destination to see the fare.",
  chooseDestination: "Choose destination",
  noFare: "The fare for this trip isn’t available. Check the fare chart at the station.",
  scrubTitle: "Drag along the line",
  scrubHint: "Tap two stops to start",
  fareMap: "Fare map",
  fareTable: "fare table",
  fareMapLabel: "Fares between all stations. Use the arrow keys to move, Enter to choose the trip.",
  /** The fare map's reading of a cell: "Mirpur 11 to Shahbag". */
  trip: (from: string, to: string): string => `${from} to ${to}`,
  /** The fare map's reading with no trip picked and no cell reached yet (planning#348 m6). */
  fareMapPrompt: "Choose a trip to see its fare",
  sameStation: "Same station",
  noFareShort: "No fare",
  legend: "Rows: from · Columns: to",
} as const;
