# ADR-0003: Contracts

- Status: Accepted
- Date: 2026-11-03

## Context

Data that crosses the network must be validated before either side trusts it. Core is dependency-free ([ADR-0001](0001-foundation-baseline.md)), so the wire shapes need their own package and one Standard Schema validation library that works with Hono, TypeScript 7 and the bundle budget.

## Decision

- `packages/contracts` holds every shape that crosses the network, written with Valibot. Today it exports the error envelope (`errorEnvelopeSchema`, `parseErrorEnvelope`) and the web-vitals payload (`webVitalPayloadSchema`, `parseWebVitalPayload`, `isWebVitalPayload`).
- Every schema is strict (`strictObject`, unknown fields rejected) and read-only, and its type is derived from the schema. A relaxation needs a new ADR ([ADR-0013](0013-api-error-format.md)).
- The Worker validates what it receives with the runtime schema. The web app imports contracts as types only, so Valibot stays out of the browser bundle.
- The web app calls the API with plain `fetch` (or a beacon), not Hono RPC (`hc`), so it imports no API code and the rule stays "apps never import each other".
- `packages/contracts/tsconfig.json` adds the `DOM` lib because Valibot's declarations reference `Blob` and `File`. `skipLibCheck` stays off.
- React Compiler runs through `@vitejs/plugin-react`'s `reactCompilerPreset` with `@rolldown/plugin-babel` and `babel-plugin-react-compiler`; [ADR-0032](0032-react-compiler-skip-gate.md) governs which components it may skip.

## Consequences

- Strict schemas make an additive response change breaking for stale clients until ADR-0013's revisit trigger fires.
- Valibot is the only runtime library in contracts; changing it means changing the layering rule too.
- React Compiler adds Babel to the build toolchain (development dependencies only). Renovate must move plugin-react, the Babel plugin and `@babel/core` together; `@babel/core` is held below 8 until the compiler plugin supports Babel 8.

Enforced by: `contracts-imports-only-core-and-schema-library`, `contracts-public-entry-only` and `web-imports-contracts-as-types-only` in `.dependency-cruiser.mts` (`scripts/policy/layering.test.ts`), and `packages/contracts/src/contracts.test.ts`.
