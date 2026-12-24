# ADR-0013: API error format and response compatibility rule

- Status: Accepted
- Date: 2026-11-05

## Context

Only our own web app uses the API, and one deployment ships both, so the only version mismatch is a browser tab left open. The standard alternative is RFC 9457 problem details.

## Decision

Every error body is `{ "error": { "code": string, "message": string } }` with `Content-Type: application/json`. `code` comes from a closed set:

| Status | `error.code`             | When                                              |
| ------ | ------------------------ | ------------------------------------------------- |
| 400    | `invalid_body`           | `POST /api/vitals` body is not JSON               |
| 400    | `invalid_payload`        | body does not match the contract                  |
| 403    | `forbidden_origin`       | cross-origin post, or one without `Origin`        |
| 404    | `not_found`              | unknown `/api/*`, or a missing Worker-first asset |
| 405    | `method_not_allowed`     | wrong method, with an `Allow` header              |
| 413    | `payload_too_large`      | body over the size cap                            |
| 415    | `unsupported_media_type` | not `application/json`                            |
| 429    | `rate_limited`           | the vitals rate limiter refused                   |
| 500    | `internal_error`         | unexpected failure; the cause is never echoed     |

Request and response schemas stay strict. An unknown request field is a bug in the client and is rejected.

## Consequences

- One error shape and nothing to negotiate.
- Any added response field breaks an open tab. At the first such change, or the first client that is not ours, revisit both rules in a new ADR with the owner.

Enforced by: `apps/api/src/error-format.test.ts`, `apps/api/src/vitals.test.ts` and the strictness tests in `packages/contracts/src/contracts.test.ts`.
