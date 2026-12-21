# ADR-0025: Map frame spans the screen above the sheet; labels and pins keep a fixed size on screen

- Status: Accepted
- Date: 2026-11-10

## Context

On a 390 px phone the map drew in a small inset box and station labels were 4 px tall, because labels and pins were sized in map units and the fit view shrinks every unit with the box. The sheet has peek, half and full heights, and the shell's map frame already ends above the sheet through `--sheet-h`.

## Decision

- The phone map frame spans the screen width and ends 8 px above the sheet through `--sheet-h`; `--sheet-peek` is 262 px. Below 768 px the map paints behind the sheet but never into the header or past the screen edges. Only the fit view re-fits when the sheet moves; a zoomed or panned view keeps its centre and zoom.
- Labels, pins and the position marker keep a fixed on-screen size, drawn in groups scaled by `unitsPerPixel` (`apps/web/src/shell/map/view.ts`) with the size from a `ResizeObserver` (`use-map-view.ts`). Line strokes use `vector-effect: non-scaling-stroke`: 7 px line, 12 px casing, 18 px shadow.
- At the fit view only the termini and marked stations are named; every station is named from `LABELS_ZOOM`. `layoutLabels` (`labels.ts`) places them in priority order (marked, then termini, then others) on the first free side and drops a label that fits nowhere.
- The schematic map draws no planes, and the plane tokens stay removed, although handoff revision 10 shows them. Forced colours use system colours.
- A full sheet hides the phone map frame (`visibility: hidden`); focus inside the map moves to the sheet grip, and "Show on map" focuses the map only after the snap has committed.

## Consequences

- Label size no longer depends on the sheet or window.
- Every new fixed-size drawing goes in a scaled group, and a new label goes through `layoutLabels`. Labels avoid each other only, not pins or the user marker.
- Real-phone behaviour (touch, safe areas, dynamic toolbars) is checked by the owner, not by tests.

Enforced by: `e2e/phone-map.e2e.ts`, `apps/web/src/shell/map/labels.test.ts`, `LineMap.test.tsx`, `view.test.ts`.
