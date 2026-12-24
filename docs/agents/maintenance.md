# Maintenance

Read when: changing tools, dependencies, pins, hooks, CI credentials, deploys, releases or Renovate.

## Rules

### Tools and dependencies

- Use Bun and the exact pins in `mise.toml`, the manifests and `bun.lock`. `bun run setup` installs the locked tools, the frozen dependencies and the hooks, once per checkout or worktree. A globally installed tool is not project evidence.
- `mise.toml` sets `tool_config.locked = true`, never the global `locked`. To update a tool pin: edit `mise.toml`, run `mise lock` (never edit `mise.lock` by hand), review `git diff mise.lock .mise` and commit both. The lock covers `windows-x64` and `linux-x64`. Every workflow that installs with mise sets `MISE_LOCKED: "1"`.
- Renovate's `minimumReleaseAge` (3 days) equals Bun's in `bunfig.toml`. Advisories skip the wait; any other newer pin needs a reason in the PR. `bun-types` equals the version `@types/bun` depends on.
- Renovate merges patch and minor updates of devDependencies, Actions and tools, and lockfile maintenance, once the required checks pass. Majors and runtime dependencies are merged by hand. If a bump fails on the mise lock, run `mise lock` on its branch.
- Test hooks in throwaway repositories, never in the caller's index or worktree.

### CI and credentials

- Pin Actions to full commits with least privilege. Before a manual update, verify the official release commit. An update needs a frozen install, the canonical checks and real hook tests.
- A job with a credential uses no caches or downloaded artifacts, runs only for same-repository PRs by a person (every bot check joined with "and", never "or"), and never cancels in progress. No bot gets a token.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` live only in the GitHub environments `preview` and `production`. No token ever lives in the repository folder. Use one token with an expiry, limited to one account, per environment ([tokens](../runbooks/maintenance-runbook.md#cloudflare-tokens)).
- GitHub security settings are owner-only and changed only in the repository settings.

### Deploys and releases

- Preview: same-repository PRs by a person get the Worker `metro-station-finder-pr-<number>`. Roll one back with `wrangler rollback --name metro-station-finder-pr-<number>`, never against `metro-station-finder`, which is production.
- Production: `production-deploy.yml` ships a stable tag or `main` after the owner's approval and rolls back on failure ([deploy runbook](../runbooks/deploy-runbook.md)). A passing gate authorizes no deploy or release. Undo a bad change with a reviewed, signed revert.
- No workflow drafts or publishes releases or holds a credential for it ([ADR-0027](../adr/0027-github-native-releases.md)).
- Raising a Google quota cap needs the rule in [ADR-0039](../adr/0039-zero-cost-guardrails.md) and the owner's sign-off.

## Enforced by

- `scripts/gates/configuration.ts`: pins that disagree, different release ages, a changed `trustedDependencies`. Fix the pin, not the check.
- `scheduled-checks.yml`: Cloudflare token expiry and `bun audit`, weekly. Workflow rules: [quality gates](quality-gates.md#enforced-by).

## Read more

- [ADR-0004](../adr/0004-supply-chain-and-ci-policy.md), [ADR-0006](../adr/0006-cloudflare-preview.md), [ADR-0012](../adr/0012-production-deploy.md).
