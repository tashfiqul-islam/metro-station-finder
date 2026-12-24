# ADR-0004: Supply-chain and CI policy

- Status: Accepted
- Date: 2026-11-03

## Context

The repository deploys with a Cloudflare token, so a bad dependency, tool or Action could reach production.

## Decision

- Pin every runtime, tool, dependency and Action exactly, at the newest stable release at least three days old. Bun (`minimumReleaseAge = 259200`) and Renovate (`"3 days"`) must agree. Security fixes may skip the wait; any other early pin needs a recorded reason.
- Run no dependency install scripts: `"trustedDependencies": []`.
- Workflows are linted by pinned actionlint and zizmor. They start from `permissions: {}`, give each job only what it needs, pin Actions to full commits, set `persist-credentials: false`, use a pinned runner image and pass untrusted values only through `env`.
- `bun run scan:dependencies` is plain `bun audit`, with no `--ignore`.
- Commits follow Conventional Commits, checked by a hook and in CI.
- Gitleaks scans the whole Git history (`bun run scan:history`).
- The `main` ruleset requires the checks listed in [quality gates](../agents/quality-gates.md), pull requests, signed commits and resolved conversations, and forbids force-push, deletion and bypass. A branch need not be up to date with `main`.

Three exceptions stand. Remove each when its reason ends; never extend one silently.

| Exception                                                          | Reason                                                | Ends when                                |
| ------------------------------------------------------------------ | ----------------------------------------------------- | ---------------------------------------- |
| `trust_policy_excludes` for `@yarnpkg/libzip@3.2.2` in `mise.toml` | A Renovate dependency published without provenance    | Upstream publishes provenance again      |
| `overrides` for `ws` in `package.json`                             | The 1.x Cloudflare Vite plugin pins a vulnerable `ws` | The toolchain needs `ws` 8.23.0 or newer |
| Two fingerprints in `.gitleaksignore`                              | A deleted key in the legacy history                   | Never: the history does not change       |

## Consequences

- Updates arrive as checked pull requests, at least three days after release.
- Nothing expires an exception automatically.

Enforced by: `scripts/gates/configuration.ts`, `scripts/ci/commit-message.ts`, `scripts/ci/required-checks.test.ts`, and `bun run lint:workflows`, `renovate:check`, `scan:dependencies` and `scan:history`.
