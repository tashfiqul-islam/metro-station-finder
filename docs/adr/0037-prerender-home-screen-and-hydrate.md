# ADR-0037: Prerender every page at build time and hydrate it

- Status: Accepted
- Date: 2026-12-15

## Context

Without HTML in the page, the first paint waits for the script. The CSP forbids inline scripts and styles, and there is no server rendering.

## Decision

1. The build renders every page to HTML (`scripts/build/prerender.ts`): one per route, one per station and one per ordered pair of stations, each with its own title and canonical address. Cloudflare serves them as files.
2. The build fails on an empty page, an inline script or style, a page that links another screen's files, and a route, station or fare pair without a page.
3. The browser hydrates a page only when it matches the address; otherwise it renders afresh. Anything that differs between the build and the browser, such as stored choices, waits until after hydration (`useHydrated()`).
4. Web vitals and the offline worker start after load, when the page is idle.

## Consequences

- A component must draw the same at build time and at hydration; a mismatch fails the browser tests.
- A press before hydration does nothing.
- A new route needs a line in `ROUTE_SCREENS` (`scripts/build/route-table-preload.ts`).

Enforced by: `scripts/build/prerender.test.ts`, `apps/web/src/prerender.test.tsx` and `e2e/route-pages.e2e.ts`.
