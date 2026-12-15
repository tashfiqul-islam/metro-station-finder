# ADR-0004: Supply-chain and CI policy

- Status: Accepted
- Date: 2026-11-03
- Ticket and specification: METRO-20, `metro-foundation-completion` revision `2026-11-03-r1`

## Context

Dependencies, tools and Actions were pinned by hand with no update automation, no release cooldown, no workflow lint, no commit-message rule and no Git-history secret scan. Evidence: [METRO-20 evidence](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-foundation-supply-chain.md), [quality gates](../agents/quality-gates.md) and [maintenance](../agents/maintenance.md).

## Decision

- We will pin every runtime, tool, dependency and Action exactly, at the latest stable release that is at least three days old. Bun enforces `install.minimumReleaseAge = 259200` seconds; Renovate (`.github/renovate.json5`: bun, mise and github-actions managers, grouped ecosystems, weekly lock maintenance, dependency dashboard, digest-pinned Actions) uses the same `minimumReleaseAge` ("3 days"). `scripts/gates/configuration.ts` fails when the two differ. Security fixes may bypass the cooldown; any other pin newer than the cooldown needs a recorded reason (hk and mise are kept because `hk.pkl` pins the matching schema and the CI runner pins mise; `jdx/mise-action` was bumped once on explicit owner instruction).
- We will trust no dependency install scripts: the root `package.json` declares `"trustedDependencies": []` (METRO-46), enforced by `scripts/gates/configuration.ts`; additions need a reviewed change to both.
- We will validate the Renovate configuration with the pinned `renovate-config-validator` in `check`. Renovate is pinned in `mise.toml` as `npm:renovate` with one scoped exception, `trust_policy_excludes = ["@yarnpkg/libzip@3.2.2"]`, approved by the owner on 2026-11-03 because that transitive release has no provenance although 3.2.0 had. As a Bun dependency Renovate would make `bun audit` fail (deepmerge has no fix). Remove the exception when upstream publishes provenance again.
- We will lint workflows with pinned actionlint and zizmor (offline, no config file, pedantic persona) in `check`. Workflows use `permissions: {}` at the top, explicit `contents: read` per job, full-SHA Actions with version comments, `persist-credentials: false`, a pinned runner image and untrusted values only through `env`.
- We will require Conventional Commits through a `commit-msg` hook and the same script over the pull-request range in CI.
- We will scan the full Git history with the pinned Gitleaks (`bun run scan:history`, redacted) in the `security` job (in the `checks` job since planning#222). Two legacy `gcp-api-key` findings (commit `c36908bd`, built Next output) are allowlisted by exact fingerprint in `.gitleaksignore` with the owner's approval. The key is deleted (see the 2026-11-05 note below).
- Remote enforcement is a ruleset on `feature/metro-rebuild` (required `Quality gates`, up-to-date branch, pull request, signed commits, resolved threads, no force-push or deletion, no bypass). The same ruleset for `main` is owner-applied. Note 2026-11-05: both rulesets now exist and require `Quality gates` and `Reviewer record`; see [workflow](../agents/workflow.md#independent-review). Note 2026-11-11 (METRO-134): the `feature/metro-rebuild` ruleset is to drop the up-to-date requirement once the owner turns it off; `main` keeps it ([quality gates](../agents/quality-gates.md)).

## Consequences

- Dependency updates arrive as reviewed pull requests and are never newer than three days unless security requires it.
- The tool trust exception and the history allowlist are standing, reviewed exceptions that must be revisited, not silently extended.
- Renovate behavior on this repository is unobserved until the app processes the configuration.
- Intermediate, unreviewed commits cannot land with non-conventional subjects.

## Notes

- 2026-11-05: The legacy Google Maps API key is deleted (confirmed by the owner).
- 2026-11-17 (METRO-164): A third standing exception. `bun audit` reports GHSA-fc5q-39xc-vjpf (high, ReDoS through repeated extglobs, affected `<= 4.0.7`) against `picomatch` 4.0.7. Evidence: `bun audit` output (Repo-verified, 2026-11-17); the GitHub advisory page lists no patched version and `bun pm view picomatch` shows 4.0.7 as the newest release (Web-verified, 2026-11-17). `scan:dependencies` runs `bun audit --ignore=GHSA-fc5q-39xc-vjpf`, one exact advisory ID and nothing broader. `picomatch` is reached only through dev tools (`vite`, `vitest`, `knip`, `dependency-cruiser`, `@rolldown/plugin-babel`, and `tinyglobby` and `fdir` under the first two) with patterns written in this repository, so the runtime exposure is Inferred to be none. It is also not in the shipped output: `grep -ril picomatch apps/web/dist` after `bun run build` finds nothing (Repo-verified at the METRO-164 head; `dist` is not committed, so re-run it). Decided by the coordinator under the owner's standing delegation; the owner can reverse it. Remove the flag when a patched release is published, and re-check at every dependency update.
- 2026-12-13 (planning#180): `shortcut:` a root `package.json` `overrides` entry forces `ws` to `8.23.1`. `bun audit` failed on GHSA-37g9-w4hg-h9qr (high, memory exhaustion through unbounded automatic pong responses, affected `>=8.0.0 <8.23.0`) against `ws` 8.21.0 (pinned exactly by miniflare) and 8.22.0 (pinned exactly by `@cloudflare/vite-plugin`, also resolved for `happy-dom`). No `--ignore` was added; every `ws` in `bun.lock` now resolves to 8.23.1, which is past the three-day cooldown. Bun reads `overrides` only from the root `package.json` (Context7-verified against bun.com/docs/pm/overrides). Limit: the override hides the toolchain's own exact `ws` pins, so a future `ws` fix is not picked up automatically. Remove the entry when the toolchain bump (planning#171) moves miniflare and `@cloudflare/vite-plugin` to non-beta releases that pin `ws` >= 8.23.0, and run `bun audit` again.
- 2026-12-13 (planning#175): Code scanning moves from GitHub's default setup (switched off by the owner) to an advanced-setup workflow, `.github/workflows/codeql.yml`, and a weekly `.github/workflows/dependency-audit.yml` runs `bun run scan:dependencies`. Both are advisory and outside `Quality gates`; evidence and sources: [METRO-175](../evidence/metro-175.md).
- 2026-12-13 (planning#171): The METRO-164 exception is gone. GitHub withdrew GHSA-fc5q-39xc-vjpf on 2026-11-18 (`withdrawn_at` in the advisory API, Web-verified), and plain `bun audit` passes with `picomatch` still at 4.0.7 (Repo-verified), so `scan:dependencies` is `bun audit` with no `--ignore`.
- 2026-12-13 (planning#171): The `ws` override stays, now at `8.23.2`. Its removal condition does not hold: every `@cloudflare/vite-plugin` 1.x release up to the cooldown-eligible 1.72.1 pins a `-beta` miniflare (1.72.1 pins `5.20261201.0-beta`, which Bun resolves as the root `miniflare`), although each `ws` pin in the tree is now `8.23.1` (Repo-verified in `bun.lock`; `npm view`). `@cloudflare/vite-plugin` 2.0.1 pins the non-beta `5.20261207.1` and 2.0.3 pins the non-beta `5.20261208.1` (`npm view`, 2026-12-13), so re-check the condition in metro-station-finder/planning#187 (vite-plugin 2). Until then `@cloudflare/vite-plugin` 1.72.1 also brings a nested wrangler 4.171.0 and the beta miniflare 5.20261201.0-beta on workerd 1.20261201.1, so `vite dev`, `vite build` and `vite preview` run a different workerd than the root wrangler 4.172.1 (workerd 1.20261207.1) that `wrangler types`, the dry-run deploy and the Vitest plugin use (Repo-verified in `bun.lock`).
- 2026-12-13 (planning#179): The `ws` override and the nested wrangler, miniflare and workerd drift above stay. planning#179 was re-scoped to Hono 5 only (CTO decision), and `@cloudflare/vite-plugin` remains on 1.72.1. Plugin 2.x would satisfy the removal condition: 2.0.1 pins the non-beta miniflare `5.20261207.1` and 2.0.3 pins the non-beta `5.20261208.1`, both with `ws` `8.23.1` and no wrangler dependency (`npm view`, 2026-12-13). Plugin 2 is tracked by metro-station-finder/planning#187, split from planning#179, which waits for a stable GA label and owner approval, because v2 changes the config file and the deploy path. When that ticket lands, check this condition again and remove the override.

## Alternatives considered

- Renovate as a Bun dependency: fails the dependency audit.
- Running the validator through unpinned `bunx`: outside the lockfile, audit and cooldown.
- Dropping the in-`check` validator: gives up a pinned validation of the configuration.
- Allowlisting history by commit range instead of fingerprint: hides future findings in that range.

## Confirmation

- `scripts/gates/configuration.ts` (exact pins, matching Bun and Renovate cooldown, empty `trustedDependencies`), `scripts/ci/commit-message.ts` with the `commit-msg` hook in `hk.pkl`, `bun run lint:workflows` and `bun run renovate:check` (all in `bun run check`), the commit-message range check and `bun run scan:history` (CI `Security` job only, not in `check`).
- The standing exceptions (tool trust exception, history allowlist) have no automated expiry: `None (policy)`.
