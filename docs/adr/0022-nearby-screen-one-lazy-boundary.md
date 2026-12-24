# ADR-0022: Nearby is one lazy boundary, with a WAI-ARIA combobox for stations

- Status: Accepted
- Date: 2026-11-09

## Context

Each lazily loaded part costs bytes and adds its own loading and failure states. The station picker needs a pattern that screen readers and keyboards already know.

## Decision

- The whole Nearby screen loads through one lazy boundary. The map is not in it: the shell owns the map ([ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md)), so the map draws even when the screen fails to load.
- The station picker (`features/station-picker/`) follows the W3C combobox pattern. Focus stays on the input and `aria-activedescendant` names the active option. Typing makes the first option active. Escape closes the list, then clears the text. Keys pressed while composing text are ignored.
- One polite status holds the result count or the no-match text.
- Matching ignores case, spaces and hyphens, and knows aliases and Bangla names.
- A picked station shows its place on the line, its fares, a Directions link and "Show on map". It asks Google for nothing.

## Consequences

- A lazy part that imports from the entry can pull code into the first visit; measure after adding one.
- How screen readers announce the combobox has not been checked by hand.

Enforced by: the tests in `apps/web/src/features/station-picker/` and `apps/web/src/features/nearby/`, and `e2e/station-picker.e2e.ts`.
