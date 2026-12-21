# ADR-0029: Bundle budget model v2: per-screen full closure, total lazy ceiling, deferred shell bucket

- Status: Accepted; limit values and the rule for changing them are set by [ADR-0035](0035-bundle-limits-from-a-performance-target.md)
- Date: 2026-12-13

## Context

The earlier model ([ADR-0023](0023-bundle-budget-model.md)) gave each screen only the chunks no other root reached and moved shared chunks to one shared allowance. Screens that share code then failed a bucket that had not grown, and every new shared chunk renegotiated the shared number. Shell parts loaded after first paint (the section nav, the map, the palette) had no bucket, so they failed closed as unclassified.

## Decision

`scripts/gates/bundle-budget.ts` (`bun run bundle:check`) reads the Vite manifest and limits each bucket in raw and gzip bytes, gzip per file. That file holds the exact limits.

- First visit: first-visit JS (the `index.html` entry, its static `imports` closure and `theme-boot.js`), first-visit CSS, the first-visit preload (the route table and its static imports), and the home screen preload ([ADR-0036](0036-slow-4g-lcp-home-screen-preload.md)).
- Each screen: a chunk `src/routes.tsx` loads, counted as its full static closure with CSS, shared chunks included, plus the route table's closure. One limit for every screen.
- Deferred shell: the union of the closures of the deferred shell roots (`DEFERRED_SHELL_ROOTS`): top-level modules of `src/shell/`, the theme reveal, the Maps adapter, the worker registration, the web-vitals chunk, the vitals sender and the start-up chunk.
- Map layer: the closure of `src/shell/map/MapLayer.tsx` ([ADR-0030](0030-persistent-map-layer-and-app-maps-provider.md)).
- Palette: the closures of `PALETTE_ROOTS` under `src/shell/palette/` ([ADR-0034](0034-command-palette.md)).
- Total lazy ceiling: every lazy JS and CSS file once.
- Worker: `sw.js`, outside the manifest and the ceiling.

A chunk several roots reach counts in each of their buckets and once in the ceiling. A shell, map layer or palette closure that reaches a `src/features/` key fails. Fail closed: a missing manifest, a missing file, an unlisted emitted file, a preload outside the route table and home screen, and a lazy chunk no root reaches each fail with a fixed message naming the bucket. A CSS-only key whose stylesheet a bucket already counts is classified. A new screen adds one `defineRoute` entry and no limit line.

## Consequences

- Screens share code without moving bytes between buckets; a failure names the bucket that grew.
- Heavy shared code shows in every screen that loads it, by design.
- Fonts and third-party scripts are not counted.

Enforced by: `scripts/gates/bundle-budget.test.ts`, `scripts/gates/gates.test.ts`, `bun run bundle:check`.
