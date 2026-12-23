# API and contracts

Read when: adding or changing a route, a request or response shape, an error body or an external provider call.

## Rules

- The API has one route, `POST /api/vitals` (`apps/api/src/vitals.ts`): a same-origin web-vitals report with a strict schema, answered 204. A missing or foreign `Origin` is 403 `forbidden_origin` and is never echoed; over the rate limit (keyed by the route, never by IP) it is 429 `rate_limited` before the body is read. `apps/api/src/app.ts` holds the shared middleware, the Worker-first asset and deep page routes and the `/api/*` 404 envelope; other page paths are static assets, and an unknown one gets the 404 page ([ADR-0040](../adr/0040-real-404-page.md)). Another spelling of a station's page (name, alias, any case) and the same station twice (`/fare/<id>/<id>`) are a 301 to the canonical URL, query kept (`page-redirect.ts`, planning#348); `wrangler.jsonc` sends only those paths, not fare-pair spellings, to the Worker.
- A new route registers in `createApp` before the 404 catch-all, keeps its schema in `packages/contracts`, and adds its exact path to `LOGGED_ROUTES` in `app.ts`. There is no OpenAPI document; do not add one under documentation work.
- Errors are `{ error: { code, message } }` with `Content-Type: application/json`. Schemas stay strict (`strictObject`). Validate success bodies with their contract schema before sending; build error bodies from the `ErrorEnvelope` type only. Relaxing either needs a new ADR and the owner.
- An API slice's spec settles request, response and error shapes, validation, cancellation, timeout and provider failure, with malformed, empty and provider-failure cases. Keep provider acceptance distinct from the result the user gets.

## Enforced by

- `packages/contracts` tests and `apps/api/src/error-format.test.ts` parse real error responses. Fix the response, not the schema.
- `bun run types:check` fails when the generated Worker binding types are stale.

## Read more

- [ADR-0003](../adr/0003-contracts.md), [ADR-0013](../adr/0013-api-error-format.md), [ADR-0019](../adr/0019-telemetry-endpoint.md), [architecture](architecture.md), [security](security.md).
