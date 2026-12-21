# ADR-0014: Language level per project and the Workers type source

- Status: Accepted
- Date: 2026-11-05

## Context

Every project inherited `target` and `lib` ES2022 from `tsconfig.base.json`, a floor meant for shared code, although Node 26 and workerd run newer V8 versions that support every ES2025 library feature. The Worker's API types came from `@cloudflare/workers-types` while `wrangler types` also generated a file, two sources that can drift. Cloudflare recommends generated types.

## Decision

Set the language level per project:

| Project (config)                  | target | lib                         |
| --------------------------------- | ------ | --------------------------- |
| scripts (`scripts/tsconfig.json`) | ES2025 | ES2025                      |
| api (`apps/api/tsconfig.json`)    | ES2025 | ES2025                      |
| e2e (`tsconfig.e2e.json`)         | ES2025 | ES2025, DOM, DOM.Iterable   |
| core, contracts                   | ES2022 | ES2022 (contracts adds DOM) |
| web, dom-test                     | ES2022 | ES2022, DOM, DOM.Iterable   |
| test (`tsconfig.test.json`)       | ES2022 | ES2022                      |

`tsconfig.base.json` stays at ES2022 as the floor. Shared packages and the web app stay there because they reach browsers; the [browser support matrix](0031-browser-support-matrix.md) keeps the web at ES2022.

The Workers API types come from `wrangler types` only. `apps/api` generates `worker-configuration.d.ts` with the runtime types, `apps/api/tsconfig.json` includes it with `types: []`, and no `package.json` depends on `@cloudflare/workers-types`. Regenerate with `bun run --cwd apps/api types` whenever `wrangler.jsonc`, `compatibility_date` or Wrangler changes.

Scripts do not use `nodenext` until core's imports carry extensions or core ships an `exports` map.

## Consequences

- Scripts and the Worker may use ES2025 library APIs; shared packages may not, and the type checker says so.
- A test project at ES2022 that imports an ES2025 module fails `tsc -b`. Fix it by avoiding the API in that module, or raise `tsconfig.test.json` after probing that Bun has the API, updating the policy test in the same change. Never suppress the error.
- `worker-configuration.d.ts` is large and ignored by oxlint and oxfmt. `types:check` catches stale inputs, not a hand-edited body.
- Bun-typed test projects cannot include the generated file, so `apps/api/test-env.d.ts` stays.
- Revisit when the browser matrix changes, when TypeScript ships `es2026` as stable, or when a runtime drops a feature in use.

Enforced by: `scripts/policy/language-level.test.ts` (levels, generated types, no `@cloudflare/workers-types`), `scripts/policy/binding-types.test.ts`, and `bun run types:check`.
