# ADR-0028: Screens on the History API, with typed URLs and one storage module

- Status: Accepted
- Date: 2026-12-13

## Context

Changing tab must not lose typed text or results, and a position or place text must never reach a URL or storage ([ADR-0009](0009-maps-provider-design.md)). The Navigation API is missing from some supported browsers, and a router library costs first-visit bytes.

## Decision

- `apps/web/src/navigation.tsx` owns the URL. `navigate` goes only to a path in the route table and refuses another origin or any value that looks like a position, before the URL changes.
- A screen is one `defineRoute({ path, title, params, load })` entry in `routes.tsx`. `params` gives each query name a parser. A query that is unknown, repeated, refused or looks like a position is dropped.
- Stations and fare pairs have their own addresses, `/station/<id>` and `/fare/<from>/<to>`, read as the route's typed query. Old query links are replaced in place.
- A visited screen stays mounted, hidden, so it keeps its state.
- After a navigation, never on first load, focus moves to the screen's `h1` and a polite status names the screen.
- A screen sits in the panel over the map. `layout: "map"` gives the screen to the map instead; only Nearby uses it ([ADR-0042](0042-directions-view-and-map-layout.md)).
- `storage.ts` is the only code that uses `localStorage`, with versioned keys `msf:v1:<name>` and a check on every read. Only preferences and station ids may be stored.

## Consequences

- A new screen is one table entry.
- Kept screens cost memory, and their effects must clean up fully.
- A changed stored format gets a `v2` key.

Enforced by: the `routes`, `navigation`, `storage`, `privacy` and `AppRoutes` tests in `apps/web/src/`, and `e2e/navigation.e2e.ts`.
