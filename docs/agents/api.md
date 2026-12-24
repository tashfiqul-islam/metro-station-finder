# API and contracts

Read when: adding or changing a route, a request or response shape, an error body or an external provider call.

## Rules

- The API has one route, `POST /api/vitals` (`apps/api/src/vitals.ts`): a web-vitals report from our own origin, with a strict schema, answered 204. A missing or foreign `Origin` is a 403 and is never echoed. The rate limit is keyed by the route, never by an IP, and is checked before the body is read.
- `apps/api/src/app.ts` holds the shared middleware, the asset routes and the `/api/*` 404. Page paths are static files; an unknown one gets the 404 page ([ADR-0040](../adr/0040-real-404-page.md)). `page-redirect.ts` sends another spelling of a station's page to its real address.
- A new route registers in `createApp` before the 404 catch-all, keeps its schema in `packages/contracts`, and adds its exact path to `LOGGED_ROUTES` in `app.ts`. There is no OpenAPI document.
- Errors are `{ error: { code, message } }` with `Content-Type: application/json`. Schemas stay strict. Validate a success body with its schema before sending it; build an error body from the `ErrorEnvelope` type only. Relaxing either needs a new ADR and the owner.
- Before building an API change, settle its request, response and error shapes, validation, cancellation, timeout and provider failure, with malformed and empty cases. Keep "the provider accepted it" apart from "the user got a result".

## Enforced by

- `packages/contracts` tests and `apps/api/src/error-format.test.ts` parse real error responses. Fix the response, not the schema.
- `bun run types:check` fails when the generated Worker types are stale.

## Read more

- [ADR-0003](../adr/0003-contracts.md), [ADR-0013](../adr/0013-api-error-format.md), [ADR-0019](../adr/0019-telemetry-endpoint.md), [architecture](architecture.md), [security](security.md).
