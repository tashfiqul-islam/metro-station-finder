# ADR-0030: One persistent map layer and one app-level Maps provider, fed by typed overlays

- Status: Accepted
- Date: 2026-12-13
- Ticket and specification: metro-station-finder/planning#177; no separate specification, the ticket and the CTO rulings of 2026-12-13 recorded on it are the contract. Amends [ADR-0009](0009-maps-provider-design.md), [ADR-0022](0022-nearby-screen-one-lazy-boundary.md), [ADR-0028](0028-screen-composition.md) and [ADR-0029](0029-bundle-budget-model-v2.md) by dated notes.

## Context

- Repo-verified (base `1e162a0`): each routed screen received its own `setMap(ReactNode)`; Nearby set a `MapBoundary` with the line map from an effect and cleared it on unmount. `AppRoutes` dropped the map on every route change, so the map unmounted and mounted again on each switch. The Maps provider lived inside `NearestStation` (`props.maps.Provider`); the Nearby route loader fetched the Maps adapter chunk beside the screen.
- Repo-verified (`apps/web/src/AppRoutes.maps.test.tsx` on base): with Nearby kept under a hidden `Activity`, showing it again re-ran the provider's load effect, so the provider asked its loader a second time. Only the module-level promise cache in `libraries.ts` kept that from becoming a second script request.
- Context7-verified (react.dev `<Activity>`, React 19.3.1 installed per `bun.lock`): a hidden boundary keeps state and DOM and cleans up the effects of its children only; components outside it keep running.
- Repo-verified (`@googlemaps/js-api-loader` 2.1.3 per `bun.lock`, `libraries.ts` unchanged): `setOptions` once, then `importLibrary`; the pinned `v` stays `3.66`.
- Measured on a trial build of this ticket: the line map with its CSS is 17,391 raw bytes; in the deferred shell bucket it would have made that bucket 37,506 / 15,205 against 32,000 / 14,000. The CTO ruled (2026-12-13): a separate `map-layer` bucket, and the line map moves out of `features/` so no shell closure reaches `src/features/`.
- CTO decisions (ticket): the shell owns one persistent lazy map layer and one app-level Maps provider; screens push plain typed data (highlights, user pin, trip) through context, not a ReactNode; the map persists across routes; nothing from Google loads with the page.

## Decision

We will draw one map, owned by the shell, and give screens a typed overlay instead of a map element.

- The line map lives in `apps/web/src/shell/map/` (moved from `features/line-map/` with its tests; its public API is unchanged). `shell/map/MapLayer.tsx` is the map layer: it draws an overlay on the line map inside `MapBoundary` (also moved there, with its copy in `mapCopy`). `AppRoutes` loads it with `lazyFeature` (silent while loading, the fixed failure region if its chunk fails) and renders it once in the shell's map slot, so it mounts once and stays mounted across routes.
- `shell/map/overlay.ts` holds the overlay: `MapOverlay` is `{ highlighted: StationId[], position: Coordinate | null, trip: { from, to } | null }`, plain data only. A screen calls `useMapOverlay(overlay)`; `AppRoutes` gives each visited route its own setter through `MapOverlayContext` and keeps one overlay per path. Only the shown route's overlay is drawn; a route that sets none draws the bare line. An overlay equal to the stored one (`sameOverlay`) changes no state. `useMapOverlay` outside `AppRoutes` throws. `setMap`, `MapSlot` and the `maps` prop of Nearby and `NearestStation` are gone, and so is `MapsAdapter`.
- One `MapsProvider` wraps the shell in `AppRoutes`, above every screen and the map layer, so hiding or showing a screen never re-runs its load. The provider component is in the entry; its default loader (`adapters/maps/on-request.ts`) fetches the adapter's Google-facing chunk (`adapters/maps/index.ts`: the libraries and the Places and Routes services) on the first request and only then loads the Maps script. Until a feature calls `load()`, neither that chunk nor anything from Google is fetched (ADR-0009, METRO-114). Tests replace it with a fake provider or a fake loader.
- The user's position stays in memory in the overlay of the route that set it. It is never stored, logged, put in a URL or sent to our Worker (ADR-0009), and another route never draws it.
- Bundle: `src/shell/map/MapLayer.tsx` is the root of a `map-layer` bucket (ADR-0029 amendment 2026-12-13). It counts its full static closure like every bucket: its JS and CSS, the button stylesheet it shares with Nearby, and the station dataset chunk it shares with Nearby and the Maps adapter, which also counts in their buckets and once in the total. The rule that a shell closure must not reach `src/features/` covers the map layer too.

## Consequences

- Easier: Route, Line and Station screens show data on the same map with one hook call; a later Google base map (planning#156) replaces what `MapLayer` draws without touching the screens. The Maps adapter chunk now loads on the first request instead of with Nearby, so a visitor who never searches a place and never asks for a route fetches none of it.
- The entry grew by 2,401 raw bytes (246,152 to 248,553 of 250,000): the provider, its loader shim and the overlay context are in it. The first-visit JS headroom is now 1,447 raw / 1,317 gzip; the next entry change must be measured against it.
- The page now loads four stylesheets (entry, Nearby, the map layer and the button stylesheet the two share) where it loaded two; `e2e/headers.e2e.ts` and `e2e/nearest-station.e2e.ts` pin four.
- When the Nearby chunk fails to load, the map still draws; when the map layer chunk fails, its failure region takes focus like any lazy feature.
- A failed adapter chunk (for example offline at the first request) reads as Maps unavailable; whether a browser caches a failed dynamic import for the life of the page is Unverified, so the online retry may not recover it before a reload.
- Kept overlays cost one small object per visited route.

## Alternatives considered

- Keep `setMap(ReactNode)` and only stop clearing it: rejected by the CTO; a screen would still own map elements, and every screen would remount the map.
- A lazy `MapsProvider` that wraps the screens (`lazy()` around the children): rejected; the screens could not start loading until the provider chunk had loaded (a request waterfall on the first visit), and a failed provider chunk would replace the screens with the failure region.
- Count the map layer in the deferred shell and raise its limit: rejected by the CTO; a separate bucket shows the map's growth on its own.
- Keep the line map in `features/line-map/`: rejected by the CTO; the shell's closure must not carry feature code.
- An external store with `useSyncExternalStore` for the overlay: not needed; the overlay is React state in `AppRoutes`, and context carries only a stable setter.

## Confirmation

- `apps/web/src/AppRoutes.kept.test.tsx` (AC1: the same map element through two route switches; fails on base, where the map unmounts on each switch) and `apps/web/src/AppRoutes.maps.test.tsx` (AC2: Nearby, another route and back ask the Maps libraries once; fails on base with two requests).
- `apps/web/src/AppRoutes.routes.test.tsx` and `AppRoutes.nav.test.tsx` (an overlay is drawn on its own route only, again when its kept screen is shown, and `useMapOverlay` outside `AppRoutes` fails visibly), `shell/map/overlay.test.ts`, `shell/map/MapLayer.test.tsx`, `adapters/maps/index.test.ts` and `provider.test.tsx`.
- `scripts/gates/bundle-budget.test.ts` and `scripts/gates/gates.test.ts` (the `map-layer` bucket, its pinned limit, lookalike keys and the `src/features/` rule); `bun run bundle:check` on the real build.
- The existing browser journeys (`e2e/nearest-station.e2e.ts`, `place-search.e2e.ts`, `line-map.e2e.ts`, `accessibility.e2e.ts`): one script request, axe and keyboard reach.
