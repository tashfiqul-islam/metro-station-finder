# ADR-0014: Language level per project and the Workers type source

- Status: Accepted
- Date: 2026-11-05

## Context

Code that reaches browsers must stay within the [supported browsers](0031-browser-support-matrix.md); scripts and the Worker run on newer engines. Two sources of Workers types can drift apart.

## Decision

| Project                  | `target` and `lib`          |
| ------------------------ | --------------------------- |
| scripts, `apps/api`      | ES2025                      |
| e2e                      | ES2025, DOM, DOM.Iterable   |
| core, contracts          | ES2022 (contracts adds DOM) |
| `apps/web` and its tests | ES2022, DOM, DOM.Iterable   |
| `tsconfig.test.json`     | ES2022                      |

`tsconfig.base.json` holds ES2022 as the floor.

The Workers types come only from `wrangler types`, which writes `apps/api/worker-configuration.d.ts`. No package depends on `@cloudflare/workers-types`. Regenerate with `bun run --cwd apps/api types` when `wrangler.jsonc`, `compatibility_date` or Wrangler changes.

## Consequences

- The type checker stops a shared package from using an ES2025 API. Fix it by avoiding the API, never by suppressing the error.
- Revisit when the browser matrix changes.

Enforced by: `bun run typecheck` and `bun run types:check`.
