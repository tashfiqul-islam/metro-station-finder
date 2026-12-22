# ADR-0024: A small hand-written service worker keeps the app shell offline

- Status: Accepted
- Date: 2026-11-09
- Amended by: ADR-0035 (the worker counts in the total JS budget)

## Context

The app claims to work offline. Station search, the line map, fares and the line list are local data and code ([ADR-0018](0018-where-core-runs.md)), so only the files need to be on the device. Constraints: no new dependency, the bundle limits, an unchanged CSP ([ADR-0011](0011-security-headers.md)), and the position goes to Google only ([ADR-0009](0009-maps-provider-design.md)).

## Decision

One classic worker, `/sw.js`, written by hand in `apps/web/src/sw/` (logic in `worker.ts`), built by `scripts/build/sw-plugin.ts` after the client build.

- Precache: every hashed file, `/`, each route page by its path (for example `/fare`), the small icons, `favicon.ico`, the manifest and `theme-boot.js`; the build fails unless every Vite manifest file is listed. The cache `metro-shell-<version>` hashes the files, the worker and the kill flag. Install is all or nothing. Data Saver skips it.
- Fetch: only same-origin GET. `/api/*`, `/sw.js` and other origins are never handled or cached (Chromium skips the worker for `/api/*` via `addRoutes`). Navigations are network first with a 3 s timeout, falling back to the cached route page or `/`, never written back. `/assets/` is cache first. Keys drop the query string, so no position or place name is stored.
- Update: a new worker waits and never calls `skipWaiting` on its own. The page offers "A new version is ready." with Reload and Dismiss; Reload activates it, which keeps its own and the newest older cache, and reloads once.
- Registration loads lazily after load and idle, in production builds only, with `updateViaCache: "none"`.
- `/sw.js` is served worker-first (`apps/api/src/app.ts`), revalidating, never immutable; a missing file is a no-store 404, never HTML.
- Offline wording exists only in the Nearby notice and the manifest description.
- Kill switch: `METRO_SW_KILL=1 bun run build` writes a worker that deletes every `metro-shell-` cache and unregisters itself.
- The worker counts in the total JS budget ([ADR-0035](0035-bundle-limits-from-a-performance-target.md)); `bundle:check` fails if the app registers `/sw.js` and the build lacks it (`WORKER_MISSING` in `scripts/gates/bundle-budget.ts`).

## Consequences

- Every first visit and update downloads the whole shell after idle.
- A tab open through two deploys can fail a lazy chunk and shows the reload region.
- Playwright route stubs miss worker-controlled pages, so e2e defaults to `serviceWorkers: "block"`.
- Revisit on a Vite, Workers Static Assets or `@cloudflare/vite-plugin` upgrade.

Enforced by: `apps/web/src/sw/*.test.ts`, `scripts/build/sw-plugin.test.ts`, `scripts/gates/bundle-budget.test.ts`, `apps/api/src/assets-route.test.ts`, `e2e/offline-shell.e2e.ts`, `e2e/station-picker.e2e.ts`.

## Amendments

- 2026-12-22, planning#321: the worker's own bundle bucket was deleted; it counts in the total JS budget.
