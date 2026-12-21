# ADR-0019: Real-user web vitals through a same-origin telemetry endpoint

- Status: Accepted
- Date: 2026-11-08

## Context

The bundle budget is a proxy for load speed, not a measurement. We want real-user Core Web Vitals at p75 (LCP at most 2.5 s, INP at most 200 ms, CLS at most 0.1). The product has no analytics and no third-party script apart from Google Maps, the CSP lists exact hosts ([ADR-0011](0011-security-headers.md)), and the user's position goes to Google only ([ADR-0009](0009-maps-provider-design.md)).

## Decision

- Measure LCP, INP and CLS only, with `web-vitals` (exact pin), and report each to our own Worker at `POST /api/vitals`. `web-vitals` and the sender `apps/web/src/vitals-report.ts` load lazily after the page is idle. Adding a metric needs a budget decision.
- Contract: `webVitalPayloadSchema` in `@metro/contracts` is a strict object of `name`, `value` (finite, bounded), `rating`, `navigationType` and `id`. No URL, path, referrer, user agent, position or free text can be expressed.
- Client (`apps/web/src/vitals.ts`): copies those five fields by name and sends JSON with `fetch` (`keepalive`, no credentials, `referrerPolicy: "no-referrer"`), never `sendBeacon`. Production builds only; it never reads the location, referrer or a position. Offline or failed sends are dropped.
- Server (`apps/api/src/vitals.ts`, `apps/api/src/app.ts`), in order: `Origin` must equal the request's own origin, else 403 `forbidden_origin`; then the Workers rate limiting binding `VITALS_RATE_LIMITER` (300 calls per 60 s, keyed by the constant route, never an IP; namespaces 2341 production, 2342 previews), else 429 `rate_limited`; a missing binding is a 500. Then `application/json` only, a 512-byte cap enforced before parsing, and contract validation. Success is 204. Every rejection uses the fixed envelope and never echoes input. Other methods get 405.
- Logging: an accepted report adds one `vital` object (`name`, `value` rounded to four decimals, `rating`, `navigationType`) to the existing request line; `id`, IP and headers are not logged. Read it in Workers Logs by `path = /api/vitals`.

## Consequences

- p75 vitals with no third-party script, CSP change, cookie, storage or cost. Retention is that of Workers Logs, so this is a diagnosis aid.
- Anyone can post valid reports, so the data is indicative. The binding caps downstream work, not Worker requests. The per-IP Cloudflare rule is an owner step ([deploy runbook](../runbooks/deploy-runbook.md)) and must also match percent-encoded paths.
- Revisit when traffic nears 60 reports per minute at one location, when a longer-lived store is wanted, or when the budget changes.

Enforced by: `packages/contracts/src/contracts.test.ts`, `apps/api/src/vitals.test.ts`, `apps/web/src/vitals.test.ts`, `e2e/vitals.e2e.ts`.
