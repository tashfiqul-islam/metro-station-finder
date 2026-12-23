# ADR-0036: Preload the home screen, draw the first screen without its lazy boundary, and add a Slow 4G LCP tripwire

- Status: Accepted
- Date: 2026-12-15
- Amended by: ADR-0035 (decision 3), ADR-0037 (decision 5)

## Context

On Lighthouse's DevTools Slow 4G preset (562.5 ms per request, 1,474.56 Kbps, 4x CPU) the first paint of `/` missed the 2,500 ms LCP target. Request waves, not script, were the bottleneck: the home screen's chunks were discovered only after the entry ran, many small files queued on HTTP/1.1 connections, and React held the reveal of a resolved lazy boundary for up to 300 ms.

## Decision

1. **Preload the home screen.** `scripts/build/route-table-preload.ts` adds the home screen (`src/features/nearby/Nearby.tsx`) and its static imports as `modulepreload` beside the route table. Its stylesheets are linked as stylesheets in `index.html` (ADR-0037).
2. **Draw the first screen without its lazy boundary.** `AppRoutes` loads the first route's screen itself and draws it directly once loaded, so its commit is not a held retry. Later routes keep their lazy boundaries.
3. **No separate preload budget.** The home screen's preloaded scripts count in the total JS budget of [ADR-0035](0035-bundle-limits-from-a-performance-target.md).
4. **Fewer first-screen requests.** `apps/web/vite.config.ts` gives the client build Rolldown `codeSplitting` groups (`home-shared`, `home-small`, `home-rest`, plus ADR-0037's `app` group) so small shared files arrive in a few requests. `output.strictExecutionOrder` is not set; the build has no chunk cycle and grouped modules have no cross-module side effects at load.
5. **A throttled check in CI.** `e2e/web-vitals-lab.e2e.ts` runs seven cold loads on that preset and fails when the median LCP exceeds `LCP_LIMIT_MS` (2,500 ms, `scripts/smoke/vitals-lab.ts`), when any CLS exceeds 0.1, or when a load reports no LCP.

## Consequences

- A deep link also downloads the home screen's preloaded scripts; the route pages of ADR-0037 limit that.
- The home screen is named in `ROUTE_SCREENS` (`scripts/build/route-table-preload.ts`); change it if `/` changes.
- Inline critical CSS stays out (CSP, `docs/agents/ui.md`).

Enforced by: `scripts/build/route-table-preload.test.ts`, `scripts/gates/bundle-budget.test.ts`, `apps/web/src/AppRoutes.firstscreen.test.tsx`, `e2e/route-table-preload.e2e.ts`, `e2e/web-vitals-lab.e2e.ts`, `scripts/smoke/vitals-lab.test.ts`.

## Amendments

- 2026-12-16, planning#244: the Slow 4G check holds the 2,500 ms target itself, not a looser tripwire ([ADR-0037](0037-prerender-home-screen-and-hydrate.md)).
- 2026-12-22, planning#321: the "Home screen preload" bucket, `HOME_PRELOAD_LIMIT` and `PRELOAD_OUTSIDE` were deleted with the per-chunk buckets ([ADR-0035](0035-bundle-limits-from-a-performance-target.md)).
- 2026-12-23, planning#353: the Google map loads when the app opens ([ADR-0009](0009-maps-provider-design.md) amendment). Measured on the PR preview at `0c3605f` (Chromium, cold, medians of 3) on this preset with 6x CPU (a mid-range Android): the first screen's own paint (the first LCP candidate) 1,960 ms, still under the 2,500 ms target; the map shown 10,650 ms after navigation; 583 KB transferred on open, 394 KB of it Google's (180 KB before, with no map). Target, checked by hand on a preview after a change to the map's loading (CI has no Google): the map shown within 11,000 ms on this preset with 6x CPU, and the first candidate under 2,500 ms. Field LCP now usually reports the map's tiles, the largest element once painted (phone profile: 6.6 s; desktop: 1.7 s), so `/api/vitals` LCP is the time to the map, not to the first screen; the lab check in this ADR uses the Maps stub, which draws no tiles, and still measures the first screen.
