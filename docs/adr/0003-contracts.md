# ADR-0003: Contracts

- Status: Accepted
- Date: 2026-11-03

## Context

Data that crosses the network must be checked before anyone trusts it. Core has no dependencies, so the network shapes need their own package and one schema library.

## Decision

- `packages/contracts` holds every shape that crosses the network, written with Valibot: the error envelope and the web-vitals payload.
- Every schema is strict (unknown fields are rejected) and read-only, and its type comes from the schema. Relaxing one needs a new ADR ([ADR-0013](0013-api-error-format.md)).
- The Worker validates what it receives. The web app imports contracts as types only, so Valibot never ships to the browser.
- The web app calls the API with plain `fetch`, not Hono RPC, so it imports no API code.
- `packages/contracts/tsconfig.json` adds the `DOM` lib, because Valibot's types name `Blob` and `File`.

## Consequences

- Adding a response field breaks a browser tab that still runs the old app, until ADR-0013 is revisited.
- Valibot is the only runtime library in contracts; replacing it also changes the import rule.

Enforced by: `contracts-imports-only-core-and-schema-library`, `contracts-public-entry-only` and `web-imports-contracts-as-types-only` in `.dependency-cruiser.mts`, and `packages/contracts/src/contracts.test.ts`.
