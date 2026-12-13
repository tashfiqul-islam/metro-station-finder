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
- The overlay is plain data: `MapOverlay` is `{ highlighted: StationId[], position: Coordinate | null, trip: { from, to } | null }`. Only `shell/map/overlay-context.ts` (the type and `MapOverlayContext`) is in the entry. `shell/map/overlay.ts` (`useMapOverlay`, `sameOverlay`, `NO_OVERLAY`) loads with the screens that use it. A screen calls `useMapOverlay(overlay)`; `AppRoutes` gives each visited route its own setter through `MapOverlayContext` and keeps one overlay per path. Only the shown route's overlay is drawn; a route that sets none draws the bare line. The hook sends an overlay only when it draws something different from what that screen last sent (`sameOverlay`), so an unmemoized value causes no update and no loop. `useMapOverlay` outside `AppRoutes` throws. `setMap`, `MapSlot` and the `maps` prop of Nearby and `NearestStation` are gone, and so is `MapsAdapter`.
- One `MapsProvider` wraps the shell in `AppRoutes`, above every screen and the map layer, so hiding or showing a screen never re-runs its load. Only its small React part is in the entry: it publishes `idle` (or `unavailable` with no key) and, on the first `load()`, publishes `loading` and imports the adapter chunk (`adapters/maps/index.ts`). That chunk's `startMaps` (plain TypeScript, no React) holds the watchdog, the offline retry and the Places and Routes services, loads the Maps script once and reports each state back; the provider stops it on unmount. Until a feature calls `load()`, neither that chunk nor anything from Google is fetched (ADR-0009, METRO-114). A chunk that cannot be fetched reads as unavailable, with its cause dropped. Tests pass a fake loader through the provider, or wrap a screen in a fake `MapsContext`.
- The adapter chunk imports nothing at run time from the entry: an import of `UNAVAILABLE` from `context.ts` made the bundler split React out of the entry into a shared chunk of its own (measured), so `index.ts` keeps its own copy of that one value.
- The user's position stays in memory in the overlay of the route that set it. It is never stored, logged, put in a URL or sent to our Worker (ADR-0009), and another route never draws it.
- Bundle: `src/shell/map/MapLayer.tsx` is the root of a `map-layer` bucket (ADR-0029 amendment 2026-12-13). It counts its full static closure like every bucket: its JS and CSS, the button stylesheet it shares with Nearby, and the station dataset chunk it shares with Nearby and the Maps adapter, which also counts in their buckets and once in the total. The rule that a shell closure must not reach `src/features/` covers the map layer too.
- Gate classification: Vite gives the stylesheet Nearby and the map layer share a CSS-only manifest key of its own that no chunk imports. The gate now classifies a key whose code files a classified root already counts, so that key passes; a key no root lists still fails closed. Both cases are tested in `scripts/gates/bundle-budget.test.ts`.

## Consequences

- Easier: Route, Line and Station screens show data on the same map with one hook call; a later Google base map (planning#156) replaces what `MapLayer` draws without touching the screens. The Maps adapter chunk now loads on the first request instead of with Nearby, so a visitor who never searches a place and never asks for a route fetches none of it.
- The first-visit JS grew by 840 raw / 338 gzip bytes (246,152 / 77,865 to 246,992 / 78,203 of 250,000 / 80,000), leaving 3,008 raw / 1,797 gzip of headroom for planning#160. A first cut, with the whole provider, a loader shim and the overlay logic in the entry, grew it by 2,401 raw and was reduced to what first paint needs.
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
- `apps/web/src/AppRoutes.routes.test.tsx` and `AppRoutes.nav.test.tsx` (an overlay is drawn on its own route only, again when its kept screen is shown, and `useMapOverlay` outside `AppRoutes` fails visibly), `shell/map/overlay.test.ts`, `shell/map/MapLayer.test.tsx`, `adapters/maps/services.test.ts`, `provider.test.tsx` and `provider.chunk.test.tsx` (the adapter chunk cannot be fetched).
- `scripts/gates/bundle-budget.test.ts` and `scripts/gates/gates.test.ts` (the `map-layer` bucket, its pinned limit, lookalike keys, the `src/features/` rule and both CSS-only key cases); `bun run bundle:check` on the real build.
- The existing browser journeys (`e2e/nearest-station.e2e.ts`, `place-search.e2e.ts`, `line-map.e2e.ts`, `accessibility.e2e.ts`): one script request, axe and keyboard reach.
