# ADR-0009: Maps, Places, Routes and geolocation design

- Status: Accepted
- Date: 2026-11-05

## Context

The app needs a map, place search and routes. A browser key is public, so only restrictions and quotas protect the budget, and the user's position is sensitive.

## Decision

- **Provider.** Google Maps Platform, called from the browser. The user's position goes to Google only, never to our Worker. Changing that needs a new ADR.
- **Loader.** `@googlemaps/js-api-loader` with a pinned version (`MAPS_VERSION`) and the `maps`, `places` and `routes` libraries. No `marker` library and no `mapId`.
- **When Google loads.** Only on a route that opts in (`mapLoadsGoogle`: Nearby), after the first screen has painted and the window's load event has fired, because the app is useful only to people in Dhaka who came for the map. With Data Saver on, or on 2G, it waits for a search, a map interaction or "Show Google map". Opened offline, it loads when the connection returns. Every other route never loads Google. The consent line says that Google receives the IP address and the page address when the map loads.
- **Map.** Google's raster map with our line, stations and route drawn over it as SVG. Our own schematic map shows until Google is ready and whenever it is unavailable.
- **Place search.** Autocomplete with one session token per search, closed by one `fetchFields(["location"])`; a token is never reused. No request under 3 characters or while the text is exactly a station, and a 180 ms pause first. Results are limited to Dhaka ([ADR-0041](0041-dhaka-service-area.md)).
- **Routes.** `computeRoutes` with only `distanceMeters`, `durationMillis` and `path`, which Google bills as Compute Routes Essentials. Walking is asked for once per result, and again only when the rider chooses another station. Car is asked for only when chosen, with `TRAFFIC_UNAWARE` ([ADR-0042](0042-directions-view-and-map-layout.md)). Answers are cached in memory. No route is asked for while typing or for a rough device position. The Slower pace is our own ×1.6 and costs no request.
- **Device position.** Asked for only when the rider presses "Use my location", never on load, with an 8 s limit and no high accuracy. A fix worse than 100 m, or with no accuracy, names no station and starts no route. The position is never stored, logged, put in a URL (the "Open in Google Maps" link included) or sent to our Worker.
- **"Open in Google Maps" link.** It names stations and a searched place by name and Google place ID, never by coordinate. The device's end is left out.
- **Storage.** Only station ids and Google Place IDs may be stored. Google exempts place IDs from its caching limits.
- **Attribution.** Suggestions shown without a map are followed by a plain "Google Maps" row (`translate="no"`, 4.5:1 contrast). Google's logo and terms are never covered.
- **Keys.** `metro-station-key-dev` and `metro-station-key-prod`, each restricted to its HTTP referrers and to the Maps JavaScript, Places (New) and Routes APIs. Agents never create or read keys; no key value enters the repository, logs or tests.
- **Quota.** The daily caps of [ADR-0039](0039-zero-cost-guardrails.md) bound the cost.
- **Accessibility.** The map is one tab stop. The station list is the main reading path and needs no Google.

## Consequences

- Every visit to Nearby is one map load against the daily cap.
- After a Maps version bump, the owner checks the map, search and walking route on the deployed site by hand.

Enforced by: the Google-global rules in `.oxlintrc.json` with `scripts/gates/google-global.test.ts`, `maps-library-only-in-maps-adapter` in `.dependency-cruiser.mts`, the Google console caps, and the `e2e/` location, place-search and base-map journeys.
