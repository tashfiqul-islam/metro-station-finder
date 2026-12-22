# Coming back after months away

One page to get the project working again. Commands are PowerShell from the repository root.

## Accounts the owner holds

- **GitHub**: the repository, the private `metro-station-finder/planning` tracker and the Metro project, the `preview` and `production` environments and their secrets.
- **Cloudflare**: the account that runs the Worker `metro-scaffold`, the preview Workers, the domain `metro-station-finder.com` and its redirect and rate-limit rules.
- **Google Cloud**: the Metro project with the Maps keys, quota caps, billing account and budget alert.

Agents never hold or read credentials for any of these.

## 1. Set up

```powershell
git pull
bun run setup
mise exec -- bun run playwright install chromium
```

`setup` runs `mise install --locked`, the frozen `bootstrap` and `hk install --mise`, and isolates mise from your personal config ([local workspace](../development.md)).

## 2. Check

```powershell
mise exec -- bun run check:fast   # format, lint, pins, types
mise exec -- bun run check        # every local gate
mise exec -- bun run build; mise exec -- bun run smoke
```

`main` on GitHub must show a green `Quality gates`. If it is red, fix that before anything else.

## 3. Deploy

Push a stable tag `vX.Y.Z` on a merged `main` commit, or run `gh workflow run production-deploy.yml --repo tashfiqul-islam/metro-station-finder --ref main`, then approve the `production` prompt. The workflow is skipped unless the repository variable `PRODUCTION_DEPLOY_ENABLED` is `true`. Details and rollback: [deploy runbook](deploy-runbook.md). The first release: [release runbook](cutover-runbook.md).

## What usually breaks

- **mise pins.** A newer mise than `min_version` is fine; an older one fails with an upgrade message: `mise self-update`, then `bun run setup`. A personal global mise config that pins `latest` breaks `--locked`; `bun run setup` already ignores it. A tool removed upstream: bump the pin in `mise.toml`, run `mise lock`, commit both.
- **Renovate backlog.** Expect a pile of update pull requests. Merge the lockfile and patch updates first, one at a time, each on a green `Quality gates`. Close anything stale and let Renovate reopen it. A bump that fails on the mise lock needs `mise lock` on its branch.
- **Expired Cloudflare token.** Preview deploys and Scheduled checks fail with a token error. Check the expiry table and rotate ([tokens runbook](maintenance-runbook.md)). The production token is checked before every deploy.
- **Maps key quota.** The map or search stops working by the end of the day: the daily caps of [ADR-0039](../adr/0039-zero-cost-guardrails.md) are reached, or a key's restrictions changed. Check the quota page and the key restrictions in the Google console. Raise a cap only by that ADR's rule.
- **Quota caps drift.** Nothing checks the caps automatically. On each return, compare the daily caps on the Google console quota page with the [ADR-0039](../adr/0039-zero-cost-guardrails.md) table; lower any that are higher.
- **Disabled schedules.** GitHub turns off scheduled workflows after 60 days without activity. In Actions, re-enable Uptime probe and Scheduled checks, then dispatch each once ([uptime runbook](uptime-runbook.md)).
- **GitHub settings drift.** Check in repository Settings that secret scanning, push protection, private vulnerability reporting, immutable releases, Dependabot alerts and SHA-pinned Actions are on, and that CodeQL default setup is off (`codeql.yml` owns scanning).

## Where to read next

[AGENTS.md](../../AGENTS.md) for the rules and the guide map; [workflow](../agents/workflow.md) for tickets and pull requests.
