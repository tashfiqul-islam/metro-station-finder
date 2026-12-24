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
5. That test uses a stub of Google that draws no tiles. After a change to how the map loads, check a preview by hand at the same setting with 6x CPU slowdown: the target is the map shown within 11 seconds, with the first paint still under 2,500 ms.
6. The home page also preloads our Maps adapter, and the entry asks Google for the map at the window's load event, without waiting for React to hydrate the page. The map is drawn as soon as its own library is in, before search and routes.

## Consequences

- The 11-second target is missed: the map shows after 11.6 seconds (median of 3, 2026-12-25; the first paint, 2,024 ms, is within its limit). About 9 of those seconds are Google's own loading after our request: its scripts, a viewport request and the tiles, one after another.
- Asking for the `maps` library alone first gains nothing: Google then finds the files the map shares with search one round later.
- The adapter preload is our own file and asks Google for nothing, so Data Saver visitors download it too.
- If the screen at `/` changes, change `ROUTE_SCREENS` too.
- Real-user LCP on Nearby usually measures Google's map tiles, the largest thing on the screen, not our first paint.

Enforced by: `scripts/build/route-table-preload.test.ts`, `apps/web/src/AppRoutes.firstscreen.test.tsx`, `e2e/route-table-preload.e2e.ts` and `e2e/web-vitals-lab.e2e.ts`.
