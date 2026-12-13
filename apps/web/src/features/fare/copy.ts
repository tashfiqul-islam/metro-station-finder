/** All user-visible copy of Route and fare (English only; handoff revision 10). Fixed text: never an error message. */
export const fareCopy = {
  eyebrow: "Plan a trip",
  // The tab is "Fare"; the heading and every other mention is "Route and fare" (handoff, Names).
  title: "Route and fare",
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
  stop: (position: number, total: number): string => `Stop ${position} of ${total}`,
  single: "Single journey",
  stops: (count: number): string => (count === 1 ? "1 stop" : `${count} stops`),
  towards: (terminus: string): string => `Towards ${terminus}`,
  along: "Stations on this trip",
  showMore: (count: number): string => `Show ${count} more`,
  same: "Same station picked twice. Choose a different destination to see the fare.",
  chooseDestination: "Choose destination",
  noFare: "The fare for this trip isn’t available. Check the fare chart at the station.",
} as const;
