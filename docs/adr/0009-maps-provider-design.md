# ADR-0009: Maps, Places, Routes and geolocation design

- Status: Accepted
- Date: 2026-11-05
- Amended by: ADR-0041 (place search is restricted to the Dhaka area); planning#345 (route path); planning#353 (load on open); ADR-0042 (car routes)

## Context

The app needs a map, place search and walking routes. A browser key is public, so only restrictions and quotas protect the budget, and the user's position is sensitive.

## Decision

- **Provider.** Google Maps Platform, called from the browser, with no Worker proxy. The user's position goes to Google only, never to our Worker. Changing that needs a new ADR.
- **Loader.** `@googlemaps/js-api-loader` used directly, `v` pinned to `3.66`, `channel` per environment, libraries `maps`, `places` and `routes`; no `marker` library and no `mapId`.
- **When Google loads.** When the app opens on a route that opts in (`mapLoadsGoogle`): `MapsProvider` asks once the app has hydrated and the window's load event has fired (a script added earlier holds that event back), after the prerendered screen has painted, so the adapter chunk loads beside the map layer's chunk, and the schematic stays the placeholder and the fallback (planning#353 amendment). On Data Saver or a 2G connection (Network Information API, read as the service worker reads Data Saver) the map waits for a "Show Google map" button. Opened offline, the map loads once the browser reports the connection back. On Data Saver, the first search focus, route request or map interaction asks instead. A route that does not opt in never loads Google. One `MapsProvider` sits above every screen ([ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md)).
- **Map.** The raster `Map` with our line, stations and route as an SVG overlay. The schematic SVG map shows until Google is ready and whenever it is unavailable, with no error text shown or logged.
- **Place search.** `AutocompleteSuggestion.fetchAutocompleteSuggestions` with one session token per search, closed by `fetchFields(["location"])`; a finished token is never reused. No request under 3 characters, a 180 ms debounce, `includedRegionCodes: ["bd"]` and the Dhaka area as `locationRestriction` ([ADR-0041](0041-dhaka-service-area.md)), no Pro field, and no request while the text matches a station exactly.
- **Routes.** WALKING `computeRoutes` with only `distanceMeters`, `durationMillis` and `path` (Compute Routes Essentials, planning#345 amendment), cached per rounded origin, destination and mode: one request per result, to the nearest station, and one more for a station or mode the rider chooses. DRIVING with `routingPreference: "TRAFFIC_UNAWARE"` and the same fields (still Essentials), only once Car is chosen ([ADR-0042](0042-directions-view-and-map-layout.md)). A plan that routes to several close stations is not built. Never while typing or for a rough device fix. The Slower pace is a client-side ×1.6 multiplier with no Google call.
- **Device position.** Asked only by "Use my location", never on load: `timeout: 8000`, `maximumAge: 0`, `enableHighAccuracy: false`, a 10 s watchdog. A fix above 100 m accuracy, or with none, is not shown as the nearest station and starts no Routes call. The position is never stored, logged, put in a URL or sent to our Worker. The consent line says the map loads from Google when the app opens, so Google receives the IP address and the page address; beside the button it is one sentence, and its Details disclosure holds that consent sentence and the Terms link ([ADR-0042](0042-directions-view-and-map-layout.md)).
- **Storage.** Only station ids and Google Place IDs may be stored. Recent stations keep station ids only, on the device.
- **Attribution.** Place suggestions without a map are followed by a plain "Google Maps" row (`translate="no"`, 4.5:1 contrast). Google's logo and terms are never covered.
- **Keys.** `metro-station-key-dev` and `metro-station-key-prod` (`metro-station-finder.com` and `www`), each restricted to HTTP referrers and the Maps JavaScript, Places (New) and Routes APIs. Agents never create or read keys; no key value enters the repository, logs or tests.
- **Quota.** Shared daily caps of 161 map loads, 322 Autocomplete requests, 32 Place Details requests, 32 Compute Routes requests (walks and car routes together, [ADR-0042](0042-directions-view-and-map-layout.md)) and 32 Route Matrix elements, every unused method at 0, and a $1 budget alert ([ADR-0039](0039-zero-cost-guardrails.md)).
- **Accessibility.** The map is one focusable SVG (`apps/web/src/shell/map/LineMap.tsx`), one tab stop. The station list is the primary reading path and needs no Google.
- **Content security** is [ADR-0011](0011-security-headers.md)'s.

## Consequences

- After a Maps version bump, the owner loads the deployed site and checks the map, search and walking route by hand; Google's injected styles force `'unsafe-inline'` on `style-src`.

Enforced by: the Google-global rules in `.oxlintrc.json` (`apps/web/src/**`, off in the adapter) with `scripts/gates/google-global.test.ts`, and the `maps-library-only-in-maps-adapter` rule in `.dependency-cruiser.mts`, the Google console quota caps ([ADR-0039](0039-zero-cost-guardrails.md)), and the `e2e/` location, place-search and base-map specs.

## Amendments

- 2026-12-23, planning#336: place search is restricted to the Dhaka area ([ADR-0041](0041-dhaka-service-area.md)).
- 2026-12-23, planning#345: the route request adds `path`, drawn as our SVG walk between the chosen place or device position and the nearest station, both ends marked and framed by the camera (`BaseMap.frame`); no marker library. Google's Routes SKU details (<https://developers.google.com/maps/billing-and-pricing/sku-details/routes>, read 2026-12-23) bill a request as Compute Routes Essentials unless it uses a Pro or Enterprise feature (11 to 25 waypoints, waypoint optimization, traffic-aware routing, side of road, heading, vehicle stopover; toll, two-wheeler, large vehicle, traffic on polylines); the path is none of these. The Essentials free cap is 10,000 events a month (<https://developers.google.com/maps/documentation/routes/usage-and-billing>, read 2026-12-23), and the 32-a-day Compute Routes quota stays. The owner approved a higher SKU with a free monthly cap if one had applied (2026-12-23).
- 2026-12-23, planning#355: car routes (DRIVING, TRAFFIC_UNAWARE, the same three fields: Compute Routes Essentials) when Car is chosen, sharing the 32-a-day Compute Routes cap ([ADR-0042](0042-directions-view-and-map-layout.md)).
- 2026-12-23, planning#340: oxlint rules replace the `scripts/gates/google-containment.ts` text scan for the Google global; `google-global.test.ts` proves them and keeps a text scan for the type-only form.
- 2026-12-23, planning#353, owner decision (recorded on planning#349): the Google map loads when the app opens, as Google Maps does, replacing the load after the first interaction (METRO-114, planning#197). Reason (owner): the app is useful only to people physically in Dhaka. Effect: every visit to a route that opts in makes one billable map load against the daily cap of 161, and Google receives the visitor's IP address and the page address with no interaction; the consent line says so. Measured on production `79c11e5` (Chromium, medians of 3, cold cache), interaction to map shown: desktop about 1.9 s, phone with 4x CPU and Lighthouse mobile throttling about 4.9 s; loading on open moves that wait to the start of the visit. Routes that do not opt in (Fare, Line, Settings, Station) still never load Google. No preconnect hint ships: injected into the preview's page it gained nothing measurable (phone and Slow 4G, 3 runs each), and a static one would reach Google from pages that never load it.
