/** One notice in both forms: `search` only while place search is available, `pick` otherwise. */
export interface NoticeVariants {
  readonly search: string;
  readonly pick: string;
}

/** All fixed text of the nearest-station feature. */
export const copy = {
  heading: "Nearest Metro station",
  whereHeading: "Choose a place",
  // The action in a location notice, which moves focus to the search field.
  searchLabel: "Search for a place",
  locateButton: "Use my location",
  consent:
    "Your position and the place you choose are not sent to our server. What you type in the search goes to Google to suggest places. Your position goes to Google only to work out the route between it and the station. The map loads from Google when you open Nearby (with Data Saver on or on a slow connection, only when you search, move the map or ask for it), so Google receives your IP address and the address of this site.",
  termsLink: "Terms and privacy",
  locating: "Finding your position",
  locatingSub: "This can take a few seconds indoors.",
  tryAgain: "Try again",
  // A notice's suggested next step names only what is available right now.
  denied: {
    search: "Location is turned off. Search for a place instead.",
    pick: "Location is turned off. Pick a station instead.",
  },
  unavailable: {
    search: "Your position could not be found. Search for a place instead.",
    pick: "Your position could not be found. Pick a station instead.",
  },
  // A position or place outside the Dhaka area gets this instead of a station and a walking route.
  outside: {
    search:
      "That location is outside Dhaka. Stations are found only for places in Dhaka city. Search for a place instead.",
    pick: "That location is outside Dhaka. Stations are found only for places in Dhaka city. Pick a station instead.",
  },
  // The same for a place the user just searched for, so it does not say "Search for a place".
  outsidePlace: {
    search:
      "That place is outside Dhaka. Stations are found only for places in Dhaka city. Try a place in Dhaka.",
    pick: "That place is outside Dhaka. Stations are found only for places in Dhaka city. Pick a station instead.",
  },
  // Shown instead of a station when the device located the user too roughly to name one.
  roughKnown: (size: string): NoticeVariants => ({
    search: `Your device found your position only roughly, with an error of ${size}. The nearest station could be wrong, so none is shown. Search for a place instead.`,
    pick: `Your device found your position only roughly, with an error of ${size}. The nearest station could be wrong, so none is shown. Pick a station instead.`,
  }),
  roughUnknown: {
    search:
      "Your device could not say how precisely it found your position. The nearest station could be wrong, so none is shown. Search for a place instead.",
    pick: "Your device could not say how precisely it found your position. The nearest station could be wrong, so none is shown. Pick a station instead.",
  },
  // Station names keep working in the field, so neither names a next step.
  searchUnavailable: "Place search is unavailable right now. Station names still work.",
  searchNoConnection:
    "You’re offline. Stations and fares still work. Place search returns when you reconnect.",
  resultHeading: "Nearest station",
  empty: "No station could be found for that location.",
  // Google's Routes reference requires this warning on every walking route an app shows
  // (https://developers.google.com/maps/documentation/routes/reference/rest/v2/RouteTravelMode).
  walkWarning: "Walking routes are in beta and can miss clear sidewalks or paths.",
  routeLoading: "Finding the walking route…",
  routeUnavailable: "The walking route is unavailable. The station and fare are still correct.",
  alsoNearby: "Other stations nearby",
  directions: "Directions",
  close: "Close directions",
  from: "From",
  to: "To",
  yourLocation: "Your location",
  changeStart: ", change the start",
  // A chosen place is the end of the route until Swap; the device position is the end after it.
  changeEnd: ", change the end",
  backToDirections: "Back to directions",
  swap: "Swap start and end",
  travelMode: "Travel mode",
  walkMode: "Walk",
  driveMode: "Car",
  // Said to a screen reader between the time and the distance.
  walkVerb: "walk",
  driveVerb: "by car",
  // Car routes are asked for without traffic.
  driveNote: "Car time without live traffic.",
  nearestOption: (name: string): string => `${name} (nearest)`,
  nearest: "Nearest",
  straightLine: (size: string): string => `The station is about ${size} away in a straight line.`,
  about: (distance: string): string => `about ${distance}`,
  driveLoading: "Finding the car route…",
  driveUnavailable: "The car route is unavailable. The station and fare are still correct.",
  openInMaps: "Open in Google Maps",
  /** Said before a nearby station's name, which alone shows. */
  routeTo: "Route to",
  privacy: "Your position and searches go only to Google.",
  privacyDetails: "Details",
  faresAsOf: (notice: string, checked: string): string =>
    `Fares as of: DTCA notice dated ${notice}; last checked ${checked}.`,
} as const;
