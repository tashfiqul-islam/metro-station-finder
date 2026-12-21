# ADR-0034: Command palette: an inert-page modal, one global shortcut, a fixed list of actions

- Status: Accepted
- Date: 2026-12-14

## Context

Riders open a command palette with Ctrl+K (Cmd+K on Apple platforms) or a search button and run a station or action from the keyboard. `palette.css` styles the scrim and box; a native `<dialog>` would need a reset for each user-agent rule. The controls cluster's `backdrop-filter` stops a palette inside it from covering the page. First-visit bytes and the deferred shell had no room.

## Decision

- The palette is a `role="dialog"` box with `aria-modal="true"`, named "Search stations and actions", inside the `.palette` scrim, portalled to `body`. While open, every other child of `body` is `inert`. Focus moves to the input; Escape (from anywhere), a press that starts and ends on the scrim, the shortcut again or running a row closes it, and focus returns to the opener. No `<dialog>`.
- One `keydown` listener on `document` toggles the palette on Ctrl+K or Cmd+K with no other modifier (`aria-keyshortcuts="Control+K Meta+K"`). While closed it leaves the key to a focused text field. A repeated key event does not toggle. The trigger shows "⌘K" on Apple platforms and "Ctrl K" otherwise, in the page font.
- A fixed list of five actions: Use my location, Route and fare, Line, Settings, and Switch theme. Each is listed only while its route exists (`isRoutePath`); stations are listed while Station detail exists. Filtering is a case-insensitive substring for actions and `matchStations` for stations. No fuzzy search, no new dependency. "Use my location" goes to Nearby and focuses its button through `navigate(path, { focus })`; the palette asks for no position ([ADR-0009](0009-maps-provider-design.md)).
- Three lazy chunks under `src/shell/palette/`: `PaletteLauncher.tsx` (the shortcut and open state, loaded by `AppRoutes` through `lazyFeature` after hydration), `PaletteTrigger.tsx` (the buttons) and `CommandPalette.tsx` (the dialog, on first opening). All three are `PALETTE_ROOTS` in the `palette` bucket ([ADR-0029](0029-bundle-budget-model-v2.md)). The trigger-hiding rules (`palette-launcher.css`) stay in the entry.
- A launcher or trigger chunk that cannot load draws nothing; the section nav still reaches every screen. `apps/web/src/shell/**` may not import `apps/web/src/features/**` (`shell-never-imports-features`).

## Consequences

- Ctrl+K works once the launcher chunk has run, a moment after hydration; keys typed before the dialog chunk first arrives are lost.
- Cost if wrong: a browser mishandling `inert` could reach the page behind the dialog.

Enforced by: `apps/web/src/shell/palette/` tests, `apps/web/src/AppRoutes.launcher.test.tsx`, `scripts/policy/layering.test.ts`, `e2e/palette.e2e.ts`, `scripts/gates/bundle-budget.test.ts`.
