# ADR-0030: One map and one Maps provider for the whole app

- Status: Accepted
- Date: 2026-12-13

## Context

Several screens draw on the map. If each owned one, the map would be rebuilt on every change of screen and Google would load again.

## Decision

- The shell draws one map (`apps/web/src/shell/map/`) and keeps it mounted across screens. If it cannot load, a fixed message shows and the screen still works.
- A screen gives the map plain data, a `MapOverlay`, through `useMapOverlay`. Only the shown screen's overlay is drawn, so a late update from a hidden screen never appears on another.
- One `MapsProvider` sits above every screen. Its first `load()` fetches the adapter and then Google; until then neither is fetched. [ADR-0009](0009-maps-provider-design.md) says when that happens.
- The position lives only in memory, in the overlay of the screen that set it.
- The shell never imports a feature.

## Consequences

- A screen draws on the map with one hook call.
- Whether screen readers announce a late map failure has not been checked by hand.

Enforced by: the `AppRoutes` tests in `apps/web/src/`, `apps/web/src/adapters/maps/provider.test.tsx`, and `shell-never-imports-features` in `.dependency-cruiser.mts`.
