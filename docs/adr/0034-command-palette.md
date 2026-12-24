# ADR-0034: Command palette

- Status: Accepted
- Date: 2026-12-14

## Context

Keyboard users want to reach a station or an action without the pointer. First-visit bytes are limited.

## Decision

- Ctrl+K (Cmd+K on Apple platforms) or the search button opens a modal dialog. The rest of the page is `inert` while it is open. Escape, a press on the backdrop, the shortcut again or running a row closes it, and focus returns to where it was.
- While the palette is closed, the shortcut is left to a focused text field.
- It lists the stations and five actions: Use my location, Route and fare, Line, Settings and Switch theme. No fuzzy search and no dependency.
- "Use my location" goes to Nearby and focuses the button there. The palette never asks for a position ([ADR-0009](0009-maps-provider-design.md)).
- It is a styled `role="dialog"` element, not a native `<dialog>`, which would need every browser style reset.
- It loads lazily. If it cannot load, the navigation still reaches every screen.

## Consequences

- The shortcut works a moment after the page starts.

Enforced by: the tests in `apps/web/src/shell/palette/`, `apps/web/src/AppRoutes.launcher.test.tsx` and `e2e/palette.e2e.ts`.
