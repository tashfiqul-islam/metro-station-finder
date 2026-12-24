# ADR-0019: Real-user web vitals through a same-origin telemetry endpoint

- Status: Accepted
- Date: 2026-11-08

## Context

We want to know how fast the app is for real riders, with no analytics service, no cookie and no way to send a position.

## Decision

- Measure LCP, INP and CLS only, with `web-vitals`, and send each to our own Worker at `POST /api/vitals`. The code loads after the page is idle, in production builds only.
- The payload is five fields: `name`, `value`, `rating`, `navigationType` and `id`. The schema is strict, so a URL, referrer, user agent, position or free text cannot be sent.
- The client copies those fields by name and sends JSON with `fetch`, without credentials or referrer. Failed sends are dropped.
- The server checks, in order: the `Origin` is ours; the rate limit (300 calls a minute per Cloudflare location, keyed by the route, never by an IP); JSON only, at most 512 bytes; and the contract. A rejection never echoes the input. Success is 204.
- An accepted report is logged as `name`, `value`, `rating` and `navigationType`. The `id`, IP and headers are never logged.

## Consequences

- No third-party script, CSP change, cookie, storage or cost. Reports last as long as Workers Logs keeps them, a few days.
- Anyone can post a valid report, so the numbers are a guide, not proof. A per-IP rule in Cloudflare limits abuse ([deploy runbook](../runbooks/deploy-runbook.md#vitals-rate-limit)).

Enforced by: `packages/contracts/src/contracts.test.ts`, `apps/api/src/vitals.test.ts`, `apps/web/src/vitals.test.ts` and `e2e/vitals.e2e.ts`.
