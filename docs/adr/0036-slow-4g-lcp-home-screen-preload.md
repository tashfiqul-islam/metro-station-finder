# ADR-0036: Preload the home screen, draw the first screen without its lazy boundary, and add a Slow 4G LCP tripwire

- Status: Accepted; the tripwire is replaced by the 2,500 ms check of [ADR-0037](0037-prerender-home-screen-and-hydrate.md)
- Date: 2026-12-15

## Context

On Lighthouse's DevTools Slow 4G preset (562.5 ms per request, 1,474.56 Kbps, 4x CPU) the first paint of `/` missed the 2,500 ms LCP target. Request waves, not script, were the bottleneck: the home screen's chunks were discovered only after the entry ran, many small files queued on HTTP/1.1 connections, and React held the reveal of a resolved lazy boundary for up to 300 ms.

## Decision

1. **Preload the home screen.** `scripts/build/route-table-preload.ts` adds the home screen (`src/features/nearby/Nearby.tsx`) and its static imports as `modulepreload` beside the route table. Its stylesheets are linked as stylesheets in `index.html` (ADR-0037).
2. **Draw the first screen without its lazy boundary.** `AppRoutes` loads the first route's screen itself and draws it directly once loaded, so its commit is not a held retry. Later routes keep their lazy boundaries.
3. **A "Home screen preload" first-visit bucket.** The home screen's preloaded scripts and stylesheets count there and still in their screen bucket. A preload outside the route table and the home screen fails `bundle:check` (`PRELOAD_OUTSIDE`). The limit is in `scripts/gates/bundle-budget.ts` (`HOME_PRELOAD_LIMIT`).
4. **Fewer first-screen requests.** `apps/web/vite.config.ts` gives the client build Rolldown `codeSplitting` groups (`home-shared`, `home-small`, `home-rest`, plus ADR-0037's `app` group) so small shared files arrive in a few requests. `output.strictExecutionOrder` is not set; the build has no chunk cycle and grouped modules have no cross-module side effects at load.
5. **A throttled check in CI.** `e2e/web-vitals-lab.e2e.ts` runs seven cold loads on that preset and fails when the median LCP exceeds `LCP_LIMIT_MS` (2,500 ms, `scripts/smoke/vitals-lab.ts`), when any CLS exceeds 0.1, or when a load reports no LCP.

## Consequences

- A deep link also downloads the home screen's preloaded scripts; the route pages of ADR-0037 limit that.
- The home screen is named in two places, the preload plugin and the gate's `HOME_SCREEN`; change both if `/` changes.
- Inline critical CSS stays out (CSP, `docs/agents/ui.md`).

Enforced by: `scripts/build/route-table-preload.test.ts`, `scripts/gates/bundle-budget.test.ts`, `apps/web/src/AppRoutes.firstscreen.test.tsx`, `e2e/route-table-preload.e2e.ts`, `e2e/web-vitals-lab.e2e.ts`, `scripts/smoke/vitals-lab.test.ts`.
