# ADR-0024: A small hand-written service worker keeps the app shell offline

- Status: Accepted
- Date: 2026-11-09

## Context

Stations, fares and the line map are local code and data, so offline use needs only the app's files on the device. A cache must never hold a position or a place name.

## Decision

One worker, `/sw.js`, written by hand in `apps/web/src/sw/` and built by `scripts/build/sw-plugin.ts`.

- **What it stores.** Every hashed file, `/`, each route and station page, the small icons, the manifest and `theme-boot.js`, all or nothing. Fare pair pages are not stored; offline they are served from the `/fare` page. Data Saver skips the download.
- **What it answers.** Same-origin GET requests only, never `/api/*` or another origin. Pages come from the network first, with the stored page after 3 seconds; hashed files come from the cache first. Cache keys drop the query string.
- **Updates.** A new worker waits. The page offers "A new version is ready." with Reload and Dismiss, and only Reload activates it.
- `/sw.js` is always revalidated, and a missing one is a 404, never HTML.
- **Kill switch.** `METRO_SW_KILL=1 bun run build` builds a worker that deletes its caches and unregisters itself.

## Consequences

- Every first visit and every update downloads the whole shell once the page is idle.
- A tab left open through two deploys can fail to load a screen and offers a reload.
- Browser tests block the worker by default, because Playwright cannot stub requests it answers.

Enforced by: `apps/web/src/sw/*.test.ts`, `scripts/build/sw-plugin.test.ts`, `scripts/gates/bundle-budget.test.ts` and `e2e/offline-shell.e2e.ts`.
