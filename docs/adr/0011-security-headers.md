# ADR-0011: Security headers, CSP and asset caching

- Status: Accepted
- Date: 2026-11-05

## Context

Cloudflare applies a `_headers` file only to static files, never to responses the Worker makes, so the headers have two sources that must agree. The Maps key is restricted by referrer, so `Referrer-Policy: no-referrer` would break it.

## Decision

- **Static files.** `apps/web/public/_headers` sets `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(self)`, HSTS for one year with subdomains, `Cross-Origin-Opener-Policy: same-origin` and an enforcing Content Security Policy. Hashed files under `/assets/*` are cached as immutable; HTML is revalidated.
- **CSP.** Everything defaults to our own origin; the exact Google hosts the app uses are the only others, and the file is their one list. `script-src` never allows `'unsafe-inline'` or `'unsafe-eval'`. `'unsafe-hashes'`, `blob:`, nonces, hashes, `'strict-dynamic'`, wildcards, workers from elsewhere and frames are refused.
- `style-src` allows `'unsafe-inline'` only for the styles Google's map code adds. Our own code ships no inline script, inline style or `style` attribute ([ADR-0021](0021-design-foundation-styling.md)).
- **Worker responses.** `secureHeaders` in `apps/api/src/app.ts` sends the same values, without a CSP, on `/api/*` and the Worker's asset responses. It also sends `Cross-Origin-Resource-Policy: same-origin`, Hono's default. `Cross-Origin-Embedder-Policy` stays off everywhere.
- **Missing assets.** `/assets/*` and `/sw.js` pass through the Worker, so a missing file is a JSON 404 with `no-store`, never an HTML page cached for a year.
- HSTS `preload` stays off. A future sign-in or payment popup needs `same-origin-allow-popups` and a change here.

## Consequences

- Keep the shared values in `_headers` and `app.ts` identical.
- `'unsafe-inline'` on `style-src` lets an injection bug restyle the page or leak attribute values through CSS. It does not allow scripts.
- Browsers remember an HSTS mistake for a year; every subdomain of `metro-station-finder.com` must serve HTTPS.
- Every `/assets/*` request invokes the Worker. Revisit at 50 percent of the plan's request allowance.

Enforced by: `apps/web/src/headers.test.ts`, `apps/api/src/security-headers.test.ts`, `apps/api/src/assets-route.test.ts`, `e2e/headers.e2e.ts`, and the production [uptime probe](../runbooks/uptime-runbook.md).
