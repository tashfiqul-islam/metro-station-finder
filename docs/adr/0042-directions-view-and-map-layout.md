# ADR-0042: The Nearby screen is a map-first directions view, with a car mode in Compute Routes Essentials

- Status: Accepted
- Date: 2026-12-23
- Amends: ADR-0009 (car routes), ADR-0022 (sheet rules of the Nearby screen), ADR-0028 (the `map` route layout)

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

- **Map layout.** A route may set `layout: "map"` (the route layout of [ADR-0028](0028-screen-composition.md)); only `/` does. The shell then marks `.app` with
  `data-layout="map"`. On a phone the screen's `.top-card` floats over the map (`position: fixed` inside `main`, so the
  focus and reading order stay card, then sheet, then map; the panel takes no backdrop filter, which would make it the
  card's containing block), the header shows only the offline chip under the card, and the sheet is drawn only while the
  screen reports content (`useSheet().setSheetShown`, `data-sheet="none"` otherwise). In the map layout the grip follows
  the content in the DOM and is drawn at the sheet's top. The card's height is `--top-h`: in rem at rest, and 102px while the screen marks the shell `data-top="directions"` (a data attribute, so at its usual size the page carries no style attribute); on a phone, a card that grows past it (a notice, larger text) writes its own height to `--top-h` through the CSSOM (`style.setProperty`, allowed by ADR-0021), never on a wider screen and not while the suggestion list is open; the map frame (the camera's clear area), the header and the full sheet start under it. From 768 px the same content is the left
  panel, as on Google Maps desktop, as tall as its content at rest.
- **Rest.** The search field, one "Use my location" button beside it, and one privacy sentence with Details opening the
  full consent text. The page `h1` stays, visually hidden.
- **Directions view.** Entered by a chosen place, an address suggestion or a good device fix. The card holds the two
  ends in route order: the rider's end ("Your location" or the place's name; pressing it opens the search to change it,
  with Back) and the station (a native select of every station, the nearest first chosen), Swap and Close, on one surface of two
  rows (planning#372: 102px, at most 112). The sheet holds, in this order: the Walk and Car modes with their times (Car
  shows no time until it is chosen, so none costs a request), the time and distance, the station (its name is the
  focused heading), "Open in Google Maps" for the chosen mode, the walking or traffic note, the fare range from that
  station, and the other nearby stations as destinations. The straight-line distance shows only when the route failed. Close goes back to rest and the whole line.
- **The map** shows only the route and its two ends while a walk is on it (`MapOverlay.walk`); a car route is drawn solid,
  a walk as round dots, both on a casing in the map's colour. The two ends carry the card's own marks, a ring for the
  start and a heavier accent ring for the end, so they change places with the direction. The station's name and the
  route's time are labels placed clear of the route, the marks and the map controls (`shell/map/labels.ts`), and a
  dotted link joins each end of Google's path, which stops at a street, to its mark. The camera leaves the controls'
  width free on both sides, and frames the route again when the map's own size changes until the rider moves the map.
  "Show the route" frames it again.
- **Car.** `RouteService.drive`: `travelMode: "DRIVING"`, `routingPreference: "TRAFFIC_UNAWARE"` (Google's default,
  named so a changed default cannot move it to Pro), fields `distanceMeters`, `durationMillis` and `path` only. Google
  bills that as Compute Routes Essentials (Maps JavaScript "Routes" billing table and "Traffic options",
  <https://developers.google.com/maps/documentation/javascript/routes/traffic-options>, Context7, read 2026-12-23). It is
  requested only when Car is chosen, once per (start, station, mode), cached in memory with the walk.
- **Direction (planning#371).** A searched place is where the rider is going, so its directions start as station to
  place; a device position starts as "Your location" to station. **Swap** reverses either, and another station keeps
  the direction.
- **Google Maps link (planning#371).** The same two ends, direction and mode as the screen. The station and a searched
  place are each a name with a Google place ID; the device position is never in the link, so its end is omitted
  (ADR-0009). Google fills in an omitted origin only; an omitted destination is left for the rider to enter.
- **Screen-to-sheet contract.** A screen spreads `SHEET_KEY` (`shell/sheet-key.ts`) on the one element a peeking sheet
  scrolls to its top edge: the directions view's whole result card, or a notice, so no card edge or control is cut
  there; the shell finds it with `SHEET_KEY_SELECTOR` (`shell/sheet.ts`).
- **Resting sheet (planning#372).** At peek the directions sheet shows the modes, the time, the station and the whole
  "Open in Google Maps" button. `--sheet-peek` is 17.75rem there, capped so that the map controls and Google's terms
  stay clear on a short phone. Google's logo and terms are never covered (planning#373): where the map is too short for
  three buttons over that row the fit button is not drawn and the sheet keeps 262px; where it is too short for the two
  zoom buttons the sheet gives up height. At 456px high or less the map is wholly behind the card and the sheet keeps
  its 262px. The map frame, the half height and a drag all leave the bottom safe area clear (planning#374). The grip's 44px row lies wholly on the sheet, never over Google's
  logo and terms, and the modes start right under it.
- **Sheet rules (Nearby).** A result, a status, a notice or a pick settles the sheet at peek; typing opens nothing (the
  list is in the card); in the map layout focus on the card or on a peeking sheet's key content keeps the peek.
  Focus on the sheet's own scroller keeps it on every route: Safari focuses the scroller, not the button, on a press.
  "Skip to content" still raises it.
- **Compute Routes cap stays 32 a day** (ADR-0039's floor of 1,000 Enterprise events / 31). Walk and Car share it: a
  result asks for one walk, and one car route only if Car is chosen, so a day serves at least 16 results that use both.

## Consequences

- The home screen gives the map most of the phone; the line disappears while directions show and returns on Close.
- The shell gains a second layout. A new map-first screen sets `layout: "map"` and draws its own `.top-card`.
- Car routes spend the same 32-a-day Routes cap as walks; on a busy day later results show the route-unavailable copy.
- Screen-reader output of the card and the mode toggle buttons, and the fixed card under 200% text zoom, are unverified by hand.

Enforced by: `apps/web/src/features/nearest-station/{LocationResult,NearestStation}.test.tsx`,
`apps/web/src/features/nearby/Nearby.test.tsx`, `apps/web/src/adapters/maps/routes.test.ts`, `e2e/directions.e2e.ts`.

## Amendments

- 2026-12-24, planning#372: the modes moved from the card to the sheet, the card is one quiet surface of 102px, the
  resting sheet shows the whole "Open in Google Maps" button, and the map draws the route in front (casing, marks by
  direction, time label, links to the marks). The dark map's roads, water and labels gained contrast
  (`tokens-map.css`). Before, the modes made the card taller and the button was cut at rest.
- 2026-12-24, planning#371, owner decision: a searched place is the destination by default, and the Google Maps link
  carries it by name and place ID. Before, every route ended at the station and the link held only the station's
  coordinate, which Google showed as a "Dropped pin" reached from the rider's current location.
