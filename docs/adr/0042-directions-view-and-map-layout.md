# ADR-0042: Nearby is a map-first directions view

- Status: Accepted
- Date: 2026-12-23

## Context

Riders already know how Google Maps gives directions. The owner decided to follow it rather than invent something, and to stay in Google's cheapest Routes tier.

## Decision

- **Layout.** Nearby sets `layout: "map"`: on a phone the search card floats over the map, and the sheet appears only when there is something to show. From 768 px the same content is the left panel.
- **At rest.** A search field, one "Use my location" button and one privacy sentence with Details.
- **Directions.** The card holds the two ends in route order, with Swap and Close. The station can be changed; the nearest is chosen first. The sheet holds the Walk and Car modes, the time and distance, the station, "Open in Google Maps", the fares and other nearby stations.
- **Direction of travel.** A searched place is where the rider is going, so the route starts at the station. A device position is where the rider is, so the route ends at the station. Swap reverses either.
- **The map** shows only the route and its two ends, a walk as dots and a car route as a solid line, until Close brings the line back. "Show the route" frames it again.
- **Travel modes.** Walk, and Car without traffic. Car shows no time until it is chosen, so it costs no request before that. Motorbike is a dearer tier, and bicycle has no coverage in Bangladesh.
- **"Open in Google Maps"** carries the same ends, direction and mode, by name and place ID. The device position is never in it ([ADR-0009](0009-maps-provider-design.md)).
- **The resting sheet** shows everything down to the whole "Open in Google Maps" button. Google's logo and terms are never covered, on short phones and above a home indicator too; there the fit button or some of the sheet's height goes first.
- A screen marks the element a resting sheet must show with `SHEET_KEY` (`apps/web/src/shell/sheet-key.ts`).

## Consequences

- Walk and Car share the cap of 32 routes a day ([ADR-0039](0039-zero-cost-guardrails.md)). Past it, results say that the route is unavailable.
- Screen-reader output of the card and the modes has not been checked by hand.

Enforced by: the tests in `apps/web/src/features/nearest-station/` and `apps/web/src/features/nearby/`, `apps/web/src/adapters/maps/routes.test.ts`, `e2e/directions.e2e.ts` and `e2e/sheet-peek.e2e.ts`.
