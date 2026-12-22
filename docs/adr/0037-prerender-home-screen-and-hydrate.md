# ADR-0037: Prerender the home screen at build time and hydrate it

- Status: Accepted
- Date: 2026-12-15
- Amends: ADR-0036 (decision 5, the throttled check holds the 2,500 ms target)

## Context

Every first paint waited for the entry, the route table and the screen chunk to run, which kept the Slow 4G LCP above the 2,500 ms target. First-visit JS had almost no room, and the CSP forbids inline scripts and styles ([ADR-0011](0011-security-headers.md)).

## Decision

1. **Prerender every page at build time.** `scripts/build/prerender.ts`, a Vite plugin, builds `apps/web/src/prerender.tsx` for Node and renders the `app` tree (`src/app.tsx`) with `renderToString` on a happy-dom document (`prerender-run.ts`, one process moving through every path). It writes `index.html` for `/`, one page per route, `station/<id>.html` per station and `fare/<from>/<to>.html` per ordered pair, each with its own title, canonical URL and `og:url`, from `generateBundle` so asset placeholders are resolved. Cloudflare serves `/fare` from `fare.html` with no Worker change.
2. **The build fails** on an empty render, a Suspense boundary, a script or a `style` attribute in the markup, a page holding `__VITE_ASSET__` or linking another route's screen, a route missing from `ROUTE_SCREENS` (`scripts/build/route-table-preload.ts`), and a station or fare pair without a page (`missingStationPages`, `missingFarePages`).
3. **Each page links its own screen's stylesheets** as stylesheets and modulepreloads the route table and its screen. Preloaded scripts count in the total JS budget ([ADR-0035](0035-bundle-limits-from-a-performance-target.md)).
4. **Hydrate without a mismatch.** The root carries `data-page`; `main.tsx` calls `hydrateRoot` only when it equals the URL's path and query, else renders afresh with `createRoot`. Content that differs between build and browser waits for `useHydrated()` (`src/hydrated.ts`). The theme button draws all three icons and CSS shows the right one. Until hydration the screen is `aria-busy="true"`.
5. **Start-up work is deferred.** Vitals and the offline worker start from `src/startup.ts` after load and idle, a deferred shell root. An `app` code-splitting group keeps the entry's static graph in one chunk.
6. **The offline worker precaches route and station pages** by path, not the fare pair pages; offline, `pageKey` serves a pair from the `/fare` page.
7. **The throttled LCP check is the target**, `LCP_LIMIT_MS` (2,500 ms); the METRO-44 control delays the entry stylesheet to prove a late paint fails.

## Consequences

- Every prerendered component must draw the same at build and hydration; a mismatch fails smoke. A press before hydration does nothing.
- A new route needs a `ROUTE_SCREENS` line. Revisit on a React or Rolldown upgrade.
- `index.html` no longer answers unknown paths: they get the 404 page, and under `station/` and `fare/` copies of `station.html` and `fare.html` with a 404 ([ADR-0040](0040-real-404-page.md)).

Enforced by: `scripts/build/prerender.test.ts`, `apps/web/src/prerender.test.tsx`, `apps/web/src/sw/worker.test.ts`, `e2e/web-vitals-lab.e2e.ts`, `scripts/smoke/vitals-lab.test.ts`.
