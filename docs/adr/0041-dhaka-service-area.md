# ADR-0041: One Dhaka service area

- Status: Accepted
- Date: 2026-12-23

## Context

A "nearest station" thousands of kilometres away helps nobody and spends a route request. The app serves people who are physically in Dhaka.

## Decision

- Core defines the area once (`DHAKA_AREA`): the bounding box of the Dhaka Metropolitan boundary, OpenStreetMap relation 13663697, read on 2026-12-23.
- Place search is restricted to it. Every device position and chosen place is checked against it before a station is named. A point outside gets the out-of-area notice: no station, no pin and no route.
- A rough device position counts as outside only when its accuracy circle cannot reach the area; otherwise it gets the rough-location notice.
- The Maps adapter enforces it again for every Google request that names a point or an area (`apps/web/src/adapters/maps/dhaka-guard.ts`), and the map cannot be moved away from Dhaka.
- **Audience.** Every guideline is chosen for Bangladesh, mainly Dhaka city, not for EU or US norms: law and privacy, taka, Bangla and English place names, and mid-range Android phones on mobile data.

## Consequences

- A box includes a few places just outside the city. A boundary polygon would replace it if riders there get wrong answers.
- A new way for a place to reach the screen must pass the same check.

Enforced by: `packages/core/src/geo/dhaka-area.test.ts`, `apps/web/src/adapters/maps/dhaka-guard.test.ts` and `e2e/out-of-area.e2e.ts`.
