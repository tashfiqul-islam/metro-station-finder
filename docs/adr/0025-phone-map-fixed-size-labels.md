# ADR-0025: Map labels and pins keep a fixed size on screen

- Status: Accepted
- Date: 2026-11-10

## Context

On a phone, labels and pins drawn in map units shrank with the map until they could not be read.

## Decision

- On a phone the map spans the screen width and ends 8 px above the sheet. It paints behind the sheet. Only the fitted view is fitted again when the sheet moves; a view the rider moved keeps its centre and zoom.
- Labels, pins and the position marker keep a fixed size on screen (`apps/web/src/shell/map/view.ts`), and so do line strokes.
- In the fitted view only the end stations and marked stations are named; every station is named once zoomed in. `labels.ts` places labels in order of importance and drops one that fits nowhere.
- A full sheet hides the map, and focus inside the map moves to the sheet's handle.

## Consequences

- Draw anything new of fixed size in a scaled group, and place any new label through `layoutLabels`.
- Touch, safe areas and moving toolbars are checked by the owner on a real phone.

Enforced by: `e2e/phone-map.e2e.ts` and the tests in `apps/web/src/shell/map/`.
