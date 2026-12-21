# ADR-0013: API error format and response compatibility rule

- Status: Accepted
- Date: 2026-11-05

## Context

Open questions: the API's error body, and whether response schemas tolerate additive change. RFC 9457 problem details is the standard option. Only our own SPA consumes the API, and one Worker deployment serves the SPA and the API together, so the only version skew is a stale open tab.

## Decision

**(a) Error format.** Every error body is `{ "error": { "code": string, "message": string } }` with `Content-Type: application/json`, no `status` member and no `Cache-Control`, except the missing-asset 404, which sets `no-store`. `code` is a closed set, extended on purpose. Current codes (`apps/api/src/app.ts`, `apps/api/src/vitals.ts`):

| Status | `error.code`             | When                                              |
| ------ | ------------------------ | ------------------------------------------------- |
| 400    | `invalid_body`           | `POST /api/vitals` body is not JSON               |
| 400    | `invalid_payload`        | body does not match the contract                  |
| 403    | `forbidden_origin`       | cross-origin or `Origin`-less post                |
| 404    | `not_found`              | unknown `/api/*`, or a missing Worker-first asset |
| 405    | `method_not_allowed`     | wrong method, with an `Allow` header              |
| 413    | `payload_too_large`      | body over the size cap                            |
| 415    | `unsupported_media_type` | not `application/json`                            |
| 429    | `rate_limited`           | the vitals rate limiter refused                   |
| 500    | `internal_error`         | unexpected failure; the cause is never echoed     |

We do not adopt `application/problem+json`. Revisit by a new ADR when a third-party consumer appears, when standard problem-details tooling is needed, or when a second error shape appears.

**(b) Response compatibility.** Response and request schemas stay strict (`strictObject`). An unknown request field is a client bug and is rejected. Revisit at the first additive response change or the first native client: the likely move is a tolerant reader on responses only (Valibot `object` or `looseObject`), which needs a new ADR, an owner decision and the tests below changed in the same pull request.

## Consequences

- One error shape and no content negotiation; no machine-readable `type` URI or `instance`.
- Any additive response change, including a new envelope field, breaks stale tabs until (b) is revisited; they show the error state.
- The API types error bodies with `ErrorEnvelope` but does not validate them at run time; tests parse real responses with `errorEnvelopeSchema`.

Enforced by: `apps/api/src/error-format.test.ts` (envelope, content type, no `status`, no `Cache-Control`), `apps/api/src/vitals.test.ts`, and the strictness tests in `packages/contracts/src/contracts.test.ts`.
