# ADR-0011: Security headers, CSP and asset caching

- Status: Accepted
- Date: 2026-11-05

## Context

Workers Static Assets apply a `_headers` file only to static responses, never to responses the Worker generates, so the SPA and the API need two header sources that must agree. The Maps browser key is referrer-restricted, so `Referrer-Policy: no-referrer` would break it. With `run_worker_first` patterns, a missing hashed asset would otherwise be answered with `index.html` marked `immutable`.

## Decision

- **Static assets.** `apps/web/public/_headers` sets on `/*`: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(self)`, `Strict-Transport-Security: max-age=31536000; includeSubDomains` (no `preload`), `Cross-Origin-Opener-Policy: same-origin`, and an enforcing `Content-Security-Policy`. On `/assets/*` it sets `Cache-Control: public, max-age=31536000, immutable`; HTML keeps the default revalidating `Cache-Control`.
- **CSP.** `default-src 'self'`; `script-src 'self' https://maps.googleapis.com https://maps.gstatic.com`; `style-src 'self' https://fonts.googleapis.com 'unsafe-inline'`; `font-src 'self' https://fonts.gstatic.com`; `img-src 'self' data: https://maps.gstatic.com https://maps.googleapis.com`; `connect-src 'self' https://maps.googleapis.com https://places.googleapis.com https://routes.googleapis.com`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`; `frame-ancestors 'none'`. There is no report endpoint.
- `'unsafe-inline'` on `style-src` exists only for the styles Google's map code injects at run time; no hash or nonce sits beside it, because browsers then ignore it. Refused everywhere: `'unsafe-inline'` on `script-src`, `'unsafe-eval'`, `'unsafe-hashes'`, `blob:`, nonces, hashes, `'strict-dynamic'`, wildcards, workers and frames.
- Our own code ships no inline style, inline script or `style` attribute; dynamic values go through CSSOM `setProperty` or data attributes ([ADR-0021](0021-design-foundation-styling.md)).
- **API.** `secureHeaders` from `hono/secure-headers` covers `/api/*` and the Worker's `/assets/*` and `/sw.js` responses with the same non-CSP values, HSTS set explicitly as `"max-age=31536000; includeSubDomains"`. Hono's other defaults stay on, including `Cross-Origin-Resource-Policy: same-origin`; `Cross-Origin-Embedder-Policy` stays off; JSON gets no CSP.
- **Missing assets.** `run_worker_first` includes `/assets/*` and `/sw.js`. An HTML answer or a bare 404 there becomes a 404 envelope with `Cache-Control: no-store`; another method gets a 405 envelope with `Allow: GET, HEAD`. Unknown page paths get the 404 page ([ADR-0040](0040-real-404-page.md)).
- **Browser checks.** The e2e fixture fails a test on any console error it does not allow, in every browser.
- A future popup flow (OAuth, payment) needs `same-origin-allow-popups` and a new amendment. HSTS `preload` stays rejected.

## Consequences

- The shared values live in `_headers` and `apps/api/src/app.ts`; keep them identical.
- `'unsafe-inline'` on `style-src` lets an injection bug restyle the page or leak attribute values through CSS selectors. It does not allow scripts.
- After a Maps version bump, the owner loads the deployed site and checks the map, search and walking route by hand, which shows a CSP block.
- An HSTS mistake is cached by browsers for a year; every subdomain of `metro-station-finder.com` must serve HTTPS.
- Every `/assets/*` request invokes the Worker. Revisit at 50 percent of the plan's request allowance: drop `/assets/*` from `run_worker_first` and the `immutable` rule.

Enforced by: `apps/web/src/headers.test.ts`, `apps/api/src/security-headers.test.ts`, `apps/api/src/assets-route.test.ts`, `e2e/headers.e2e.ts` (and the `e2e/fixtures.ts` console guard, which fails on a CSP violation), and the production uptime probe ([uptime runbook](../runbooks/uptime-runbook.md); CSP present, `nosniff` and HSTS on `GET /`, tied to `_headers` by `scripts/release/uptime-probe-workflow.test.ts`).

## Amendments

- 2026-11-07, METRO-88: the CSP is enforced with the exact Google hosts; it was report-only when accepted.
- 2026-12-23, planning#340: the production uptime probe checks the CSP is present plus `nosniff` and HSTS on `GET /`, no longer every header on both routes.
