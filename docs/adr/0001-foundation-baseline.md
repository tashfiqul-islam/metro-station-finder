# ADR-0001: Foundation baseline

- Status: Accepted; decision 6 (issue tracker) superseded by ADR-0026
- Date: 2026-11-03

## Context

The rebuild started from a scaffold whose choices lived only in guides and evidence notes. This record writes down the baseline those choices form, so later ADRs can build on it. It introduces no new decision of its own.

## Decision

1. **Bun and mise.** Bun installs, tests and runs scripts. mise pins every tool (Bun, Node, Gitleaks, hk, Pkl and the linters) exactly, with one text lockfile and a frozen bootstrap. See [development](../development.md).
2. **TypeScript 7 with a TypeScript 6 API seam.** `tsc` is TypeScript 7. `@typescript/typescript6` supplies only the JavaScript compiler API that the import parser (`scripts/gates/dependency-parser.ts`) and dependency-cruiser need.
3. **Hono on a Cloudflare Worker.** `apps/api` is a Hono application with a Worker default export, run locally in workerd.
4. **React and Vite.** `apps/web` is a React DOM application built with Vite. Router, styling and data fetching are decided in later ADRs.
5. **Core purity.** `packages/core` has no dependencies and uses ES types only. See [architecture](../agents/architecture.md).
6. **Issue tracker.** Tickets live in GitHub issues in `metro-station-finder/planning`, as [ADR-0026](0026-github-tracker.md) decides.

## Consequences

- Upgrades to the compiler, Wrangler or Vite must recheck the TypeScript 6 seam and the runtime smoke.
- Core cannot import frameworks or other packages, so shared wire shapes need their own package ([ADR-0003](0003-contracts.md)).
- Decisions 3 and 4 have no dedicated test beyond the build and the smoke suite.

Enforced by: `scripts/gates/configuration.ts` and `scripts/gates/tools.ts` (pins, cooldown, trusted dependencies), `scripts/policy/core-purity.test.ts` and the `core-imports-only-core` rule in `.dependency-cruiser.mts`, all run by `bun run check`.
