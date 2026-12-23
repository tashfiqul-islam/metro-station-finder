# ADR-0042: The Nearby screen is a map-first directions view, with a car mode in Compute Routes Essentials

- Status: Accepted
- Date: 2026-12-23
- Amends: ADR-0009 (car routes and the Compute Routes cap), ADR-0022 (sheet rules of the Nearby screen), ADR-0039 (the Compute Routes cap)

## Context

Ticket [metro-station-finder/planning#355](https://github.com/metro-station-finder/planning/issues/355), from the
v1.1 design pass [planning#349](https://github.com/metro-station-finder/planning/issues/349). The owner found the phone
home screen wasteful (a sheet over about 60% of the screen, a display title, a five-line privacy paragraph, two "Use my
location" controls) and directed, on 2026-12-23, that the app follow Google Maps' standard interaction instead of
inventing one: search a place, use your location or type an address, and the map shows the route from one point to the
other, without the rest of the line. The owner also decided that travel modes stay in the cheapest Routes tier: Car is
DRIVE without traffic; motorbike is Enterprise and bicycle has no Bangladesh coverage, so both are out.

## Decision

We will draw the Nearby screen as Google Maps draws directions.

- **Map layout.** A route may set `layout: "map"` (`routes.tsx`); only `/` does. The shell then marks `.app` with
  `data-layout="map"`. On a phone the screen's `.top-card` floats over the map (`position: fixed` inside `main`, so the
  focus and reading order stay card, then sheet, then map; the panel takes no backdrop filter, which would make it the
  card's containing block), the header shows only the offline chip under the card, and the sheet is drawn only while the
  screen reports content (`useSheet().setSheetShown`, `data-sheet="none"` otherwise). In the map layout the grip follows
  the content in the DOM and is drawn at the sheet's top. The card's height is `--top-h` in rem, taller while the screen marks the shell `data-top="directions"` (a data attribute, so the page carries no style attribute); the map frame (the camera's clear area), the header and the full sheet start under it. From 768 px the same content is the left
  panel, as on Google Maps desktop, as tall as its content at rest.
- **Rest.** The search field, one "Use my location" button beside it, and one privacy sentence with Details opening the
  full consent text. The page `h1` stays, visually hidden.
- **Directions view.** Entered by a chosen place, an address suggestion or a good device fix. The card holds the start
  ("Your location" or the place's name; pressing it opens the search to change it, with Back), the destination (a native
  select of every station, the nearest first chosen), Swap, Close and the Walk and Car modes with their times. The sheet
  holds the station, time, distance, the fare range from that station, "Open in Google Maps" for the chosen mode, and the
  other nearby stations as destinations. Close goes back to rest and the whole line.
- **The map** shows only the route and its two ends while a walk is on it (`MapOverlay.walk`); a car route is drawn solid.
  "Show the route" frames it again.
- **Car.** `RouteService.drive`: `travelMode: "DRIVING"`, `routingPreference: "TRAFFIC_UNAWARE"` (Google's default,
  named so a changed default cannot move it to Pro), fields `distanceMeters`, `durationMillis` and `path` only. Google
  bills that as Compute Routes Essentials (Maps JavaScript "Routes" billing table and "Traffic options",
  <https://developers.google.com/maps/documentation/javascript/routes/traffic-options>, Context7, read 2026-12-23). It is
  requested only when Car is chosen, once per (start, station, mode), cached in memory with the walk.
- **Swap** routes from the station to the start; the Google Maps link then names the station as its origin. The link
  never carries the user's position or place (ADR-0009).
- **Sheet rules (Nearby).** A result, a status, a notice or a pick settles the sheet at peek; typing opens nothing (the
  list is in the card); in the map layout focus on the card or on a peeking sheet's key content keeps the peek.
- **Compute Routes cap: 64 a day** (owner, 2026-12-23), for a walk and a car route per result. This is an exception to
  ADR-0039's rule (floor of 1,000 Enterprise events / 31 = 32): at 64 a day a 31-day month can reach 1,984 events, over
  the Enterprise free 1,000 if every request were Enterprise, which the app never sends; only a copied key could. The
  owner accepts that risk by merging this ADR and sets the cap in the console.

## Consequences

- The home screen gives the map most of the phone; the line disappears while directions show and returns on Close.
- The shell gains a second layout. A new map-first screen sets `layout: "map"` and draws its own `.top-card`.
- A copied browser key could bill Enterprise route requests above the free allowance up to the 64-a-day cap.
- Screen-reader output of the card and the mode radios, and the fixed card under 200% text zoom, are unverified by hand.

Enforced by: `apps/web/src/features/nearest-station/{LocationResult,NearestStation}.test.tsx`,
`apps/web/src/features/nearby/Nearby.test.tsx`, `apps/web/src/adapters/maps/routes.test.ts`, `e2e/directions.e2e.ts`.
