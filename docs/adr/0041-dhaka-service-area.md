# ADR-0041: One Dhaka service area for place search and location results

- Status: Accepted
- Date: 2026-12-23
- Amends: ADR-0009 (place search is restricted to the Dhaka area)

## Context

Ticket [metro-station-finder/planning#336](https://github.com/metro-station-finder/planning/issues/336). Release QA gave a synthetic point far outside Dhaka the result "Uttara North, about 13093.3 km" and a Google walking-route request. Place search was restricted to a box around the line with a 0.05 degree margin, which is not a defined area, and nothing checked a device position or a chosen place. The owner decided (2026-12-23) that place autocomplete works only within Dhaka city and that any position or place outside it shows an out-of-area notice.

## Decision

We will define the Dhaka area once, in `@metro/core` (`DHAKA_AREA`, `isInDhakaArea`, `mayReachDhakaArea`): the bounding box of the Dhaka Metropolitan boundary, OpenStreetMap relation 13663697, as Nominatim reported it on 2026-12-23. Place search passes this box as Google's `locationRestriction` (a strict boundary, Context7-verified against the Maps JavaScript reference and the installed `@types/google.maps` 3.67.1), alongside `includedRegionCodes: ["bd"]`. The nearest-station slice checks every device position and every chosen place against the same rule before naming a station: a valid point outside gets the fixed out-of-area notice, no station, no pin and no walking route. A rough device fix (one too coarse to name a station) is outside only when its accuracy circle cannot reach the box (`mayReachDhakaArea`, planning#337); one that can reach it keeps the rough-location notice. An invalid point keeps the empty state. The app serves people physically in Dhaka, so every guideline the project applies is chosen for Bangladesh, mainly Dhaka city: Bangladeshi law and norms for privacy and terms (not EU or US rules such as GDPR consent banners), local conventions (BDT, Bangla and English place names, local address forms), and local network and device conditions (mid-range Android phones on mobile data) for performance budgets and testing.

## Consequences

The area is one constant with one cited source, tested to hold every station. A box admits a few edge areas outside the city; a boundary polygon would replace it if riders there get wrong answers. A new way for a place to reach the screen must go through the same check (`useChosenPlace().choose` in `apps/web/src/features/nearest-station/use-chosen-place.ts` and `useLocationFix().findMe` in `use-location-fix.ts`).

Enforced by: `packages/core/src/geo/dhaka-area.test.ts`, `apps/web/src/adapters/maps/{routes,place-search,base-map}.test.ts`, `e2e/base-map.e2e.ts`, `apps/web/src/features/nearest-station/NearestStation.test.tsx`, `apps/web/src/features/nearest-station/use-location-fix.test.ts`, `e2e/out-of-area.e2e.ts`.

## Amendments

- 2026-12-23, planning#337: a rough device fix is outside only when its accuracy circle cannot reach the box (`mayReachDhakaArea`); one that can reach it gets the rough-location notice.
- 2026-12-23, planning#357: owner audience rule; every guideline is chosen for Bangladesh, mainly Dhaka city (privacy and terms, local conventions, device and network budgets).
- 2026-12-23, planning#358: Dhaka-only applies to every Google feature, enforced in the Maps adapter by one guard (`apps/web/src/adapters/maps/dhaka-guard.ts`). Every Routes request (any travel mode) refuses an origin or destination outside `DHAKA_AREA` before any network call, and place autocomplete refuses an area that reaches outside it. Place Details is not checked first, because a place's location is unknown until that fetch: only a prediction from a guarded, `locationRestriction`-bounded autocomplete is fetched, and a place that still lands outside gets the out-of-area notice. The base map is made with `restriction: { latLngBounds: DHAKA_AREA plus 0.05 degrees, strictBounds: false }` and `minZoom: 10` (Context7-verified, Maps JavaScript reference `MapRestriction`): the camera cannot pan out of the box, and the relaxed bounds let a wide screen show the whole box, so the line still fits; strict bounds would force a closer zoom there.
