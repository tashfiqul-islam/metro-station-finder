# ADR-0001: Foundation baseline

- Status: Accepted
- Date: 2026-11-03

## Context

One person maintains the project, so the toolchain must be small, pinned and the same on every machine and in CI.

## Decision

1. **Bun and mise.** Bun installs packages, runs scripts and tests `scripts/`. mise pins every tool exactly, with a lockfile and a frozen install ([development](../development.md)).
2. **TypeScript 7.** `@typescript/typescript6` stays only as the parser that dependency-cruiser needs (`scripts/gates/dependency-parser.ts`).
3. **Hono on a Cloudflare Worker** for `apps/api`.
4. **React and Vite** for `apps/web`.
5. **A pure core.** `packages/core` has no dependencies and uses ES types only ([architecture](../agents/architecture.md)).

## Consequences

- An upgrade of the compiler, Wrangler or Vite must recheck the TypeScript 6 parser and the browser smoke.
- Core cannot import a library, so network shapes have their own package ([ADR-0003](0003-contracts.md)).

Enforced by: `scripts/gates/configuration.ts`, `scripts/gates/tools.ts` and the `core-imports-only-core` rule in `.dependency-cruiser.mts`.
