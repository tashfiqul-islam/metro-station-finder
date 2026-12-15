# API and contracts

Read when: adding or changing a route, a request or response shape, an error body or an external provider call.

## Rules

- The API has one route, `POST /api/vitals` (`apps/api/src/vitals.ts`, [ADR-0019](../adr/0019-telemetry-endpoint.md)): a same-origin web-vitals report, JSON only, 512 B cap before parsing, strict schema, 204; a missing or foreign `Origin` is 403 `forbidden_origin` before the limiter, never echoed (planning#264); over the `VITALS_RATE_LIMITER` binding's limit, keyed by the route and never an IP, 429 `rate_limited` before the body is read (planning#234). `apps/api/src/app.ts` serves the shared middleware (security headers, `x-request-id`, one log line), the `/assets/*` guard and the `/api/*` 404 envelope. Contracts are the error envelope and `webVitalPayloadSchema` in `packages/contracts` ([ADR-0003](../adr/0003-contracts.md)). A new route registers in `createApp` before the 404 catch-all, with its schema in contracts and its exact path added to `LOGGED_ROUTES` in `app.ts` (any other path logs `/api/*`). `createApp(log, register)` takes a `register` hook for test probe routes. Other paths serve the SPA shell, so deep links work. There is no OpenAPI document; do not add a route or claim OpenAPI generation under documentation work.
- Errors use `{ error: { code, message } }` with `Content-Type: application/json`, not `application/problem+json`. Request and response schemas stay strict (`strictObject`). Validate success bodies with their contract schema before sending; build error bodies from the `ErrorEnvelope` type only. Relaxing either decision needs a new ADR and an owner decision ([ADR-0013](../adr/0013-api-error-format.md) lists revisit triggers).
- An API slice settles request, response and error shapes, validation, cancellation and timeout, and provider failure observations in its spec. Define deterministic contract seams and malformed, empty and provider-failure cases. Distinguish provider acceptance from the delivered user result.
- The legacy `metroServices` call was a client-side provider call, not a server contract.
- Read [architecture](architecture.md) for providers and imports, [security](security.md) for input, keys or location, [testing](testing.md) for behavior.

## Enforced by

- `packages/contracts` tests and `apps/api/src/error-format.test.ts`: parse real error responses with `errorEnvelopeSchema`. Fix the response, not the schema.
- `bun run types:check`: fails when generated Worker binding types are stale.

## Read more

- [ADR-0003](../adr/0003-contracts.md), [ADR-0013](../adr/0013-api-error-format.md), [maps design](../specifications/maps-provider-design.md).
