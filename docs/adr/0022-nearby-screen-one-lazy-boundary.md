# ADR-0022: Load the whole Nearby screen as one lazy boundary, and build the station picker as a WAI-ARIA combobox

- Status: Accepted
- Date: 2026-11-09
- Amended by: ADR-0042 (sheet rules of the Nearby screen)

## Context

Each lazy loader costs entry bytes and adds its own pending status and failure region, and the first visit has little headroom. The Nearby screen needs a station picker; the W3C APG combobox pattern keeps DOM focus on the input and names the active option with `aria-activedescendant`.

## Decision

- The Nearby screen (the nearest-station page and the station picker) loads through one lazy boundary as a route of the route table ([ADR-0028](0028-screen-composition.md)). The shell stays in the entry.
- The map is not in the boundary. The shell owns one lazily loaded map layer (`shell/map/`, with `MapBoundary`) that stays mounted across routes; the screen hands it plain data with `useMapOverlay`, and the map draws even when the screen's chunk fails. The Maps provider sits above the screens ([ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md)).
- The picker lives in `features/station-picker/` and is composed by `features/nearby/Nearby.tsx`. It is a WAI-ARIA combobox:
  - The popup is always in the DOM and shows options only while expanded. Typing makes the first option active; Escape closes the list, then clears the text; Home, End, Left and Right release the active option. Keys pressed during input-method composition are ignored.
  - One polite `output` holds the count or the no-match text. The "Browse all" button sits outside it, so it stays reachable after blur.
  - Matching ignores case, spaces and hyphens and matches aliases.
- Sheet rules ([ADR-0042](0042-directions-view-and-map-layout.md)): the list opens in the floating search card, so typing moves no sheet; a pick settles it at peek; "Show on map" drops it to peek and moves focus to the map.
- A pick carries no user position: station, place on the line, fare range from `packages/core`, the fare footnote, a Directions link that names only the station, and "Show on map". No distance, walk or Routes request.
- Icons come from per-icon modules in `icons/shapes/`, imported by the chunk that draws them. The mockups' "Sample data" tag never ships.

## Consequences

- Later parts join one screen with one loader. A lazy chunk importing an entry export can pull it into the entry; measure after such an import.
- Screen-reader behaviour (NVDA, VoiceOver) of the combobox is unverified.

Enforced by: `apps/web/src/features/station-picker/*.test.ts(x)`, `apps/web/src/features/nearby/Nearby.test.tsx`, `e2e/station-picker.e2e.ts`, `bun run bundle:check`.

## Amendments

- 2026-12-23, planning#355: the sheet rules follow the map layout ([ADR-0042](0042-directions-view-and-map-layout.md)).
- 2026-12-23, planning#348: the Directions link also carries `travelmode=walking`. It holds no user data, so the link still carries no position or origin (ADR-0009).
- 2026-12-24, planning#371: the Directions link names the station by its Google Maps name and place ID instead of its coordinates ([ADR-0042](0042-directions-view-and-map-layout.md)).
