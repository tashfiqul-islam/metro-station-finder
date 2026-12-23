# ADR-0030: One persistent map layer and one app-level Maps provider, fed by typed overlays

- Status: Accepted
- Date: 2026-12-13

## Context

Each screen used to set its own map element, so the map unmounted and mounted again on every route change, and the Maps provider lived inside Nearby, so showing a kept screen again re-ran its load. Route, Line and Station detail all need to draw on the same map. Nothing from Google may load with the page, and the user's position never leaves the browser ([ADR-0009](0009-maps-provider-design.md)).

## Decision

The shell draws one map, and screens give it plain data.

- The line map lives in `apps/web/src/shell/map/`. `shell/map/MapLayer.tsx` draws the shown route's overlay inside `MapBoundary`. `AppRoutes` loads it once with `lazyFeature` and keeps it mounted across routes. If its chunk fails, a fixed failure status shows that takes no focus, because the map is secondary to the screen.
- An overlay is data: `MapOverlay` is `{ highlighted: StationId[], position: Coordinate | null, trip: { from, to } | null }`. A screen calls `useMapOverlay(overlay)`. `AppRoutes` gives each kept screen a setter bound to its own path through `MapOverlayContext`, so a late call from a hidden screen never draws on the shown one. Only the shown route's overlay is drawn; `sameOverlay` skips unchanged values. `useMapOverlay` outside `AppRoutes` throws.
- One `MapsProvider` wraps the shell in `AppRoutes`, above every screen. Only its small React part is in the entry. The first `load()` imports the adapter chunk (`adapters/maps/index.ts`), whose `startMaps` loads the Maps script once and runs the watchdog, offline retry and Places and Routes services. Until a feature calls `load()`, nothing from Google and not the adapter chunk is fetched. A chunk that cannot load reads as unavailable.
- The adapter chunk imports nothing at run time from the entry, so React stays in the entry.
- The position lives only in memory in the overlay of the route that set it: never stored, logged, put in a URL or sent to our Worker.
- `MapLayer.tsx` is the entry of its own lazy chunk; a shell closure must not reach `src/features/`.

## Consequences

- Screens draw on one map with one hook call; a Google base map changes only what `MapLayer` draws.
- Whether the late failure status is announced by screen readers is unverified.

Enforced by: `apps/web/src/AppRoutes.{kept,maps,routes,layerfailure}.test.tsx`, `apps/web/src/adapters/maps/provider.test.tsx`, `scripts/gates/bundle-budget.test.ts`.

## Amendments

- 2026-12-23, planning#353 (owner decision, [ADR-0009](0009-maps-provider-design.md) amendment): Google now loads when the app opens, but only on a route that opts in (`mapLoadsGoogle`: Nearby). `MapsProvider` asks after hydration and the window's load event (`loadOnOpen` from `AppRoutes`), or once the browser reports the connection back if it opened offline; on Data Saver or 2G the map layer offers "Show Google map". Fare, Line, Settings and Station still never load Google. The Context line "Nothing from Google may load with the page" and the "first `load()`" of the Decision hold for every other route.
