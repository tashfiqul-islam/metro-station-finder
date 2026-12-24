# ADR-0036: Preload the home screen and hold its paint to 2,500 ms

- Status: Accepted
- Date: 2026-12-15

## Context

On slow 4G the time to first paint was lost in waves of requests, not in running script: each file was found only after the one before it had run.

## Decision

1. The build adds the home screen's files as preloads (`scripts/build/route-table-preload.ts`).
2. The first screen is drawn without a lazy boundary, because React delays the reveal of one. Later screens keep theirs.
3. Small shared files are grouped into a few chunks (`apps/web/vite.config.ts`).
4. `e2e/web-vitals-lab.e2e.ts` loads the home screen cold seven times at Lighthouse's slow 4G setting. It fails when the median LCP is above 2,500 ms or any layout shift is above 0.1.
5. That test uses a stub of Google that draws no tiles. After a change to how the map loads, check a preview by hand at the same setting with 6x CPU slowdown: the map must show within 11 seconds, with the first paint still under 2,500 ms.

## Consequences

- If the screen at `/` changes, change `ROUTE_SCREENS` too.
- Real-user LCP on Nearby usually measures Google's map tiles, the largest thing on the screen, not our first paint.

Enforced by: `scripts/build/route-table-preload.test.ts`, `apps/web/src/AppRoutes.firstscreen.test.tsx`, `e2e/route-table-preload.e2e.ts` and `e2e/web-vitals-lab.e2e.ts`.
