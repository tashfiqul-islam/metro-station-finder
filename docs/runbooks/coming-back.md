# Coming back after months away

One page from nothing to a safe release. Commands are PowerShell, from the repository root unless a step says otherwise.

## Accounts the owner holds

- **GitHub**: the repository, the private `metro-station-finder/planning` tracker with the Metro project, and the `preview` and `production` environments with their secrets.
- **Cloudflare**: the account with the Worker `metro-station-finder`, the preview Workers, the domain `metro-station-finder.com` and its redirect and rate-limit rules.
- **Google Cloud**: the project with the Maps keys, quota caps, billing account and budget alert.

Agents never hold or read credentials for any of these.

## 1. Set up

Install PowerShell 7, [mise](https://mise.jdx.dev), [Bun](https://bun.sh), Git 2.54 or newer and the [GitHub CLI](https://cli.github.com). Sign in with `gh auth login`, and set up commit signing: `main` accepts only signed commits.

```powershell
git clone https://github.com/tashfiqul-islam/metro-station-finder
cd metro-station-finder
bun run setup
mise exec -- bun run playwright install chromium
```

With an old checkout, run `git pull` instead of the first two lines. If mise asks, trust `mise.toml` (`mise trust`). What `setup` does: [local workspace](../development.md).

## 2. Check the code

```powershell
mise exec -- bun run check                              # every local gate
mise exec -- bun run build; mise exec -- bun run smoke  # the built app in a real browser
```

`main` on GitHub must show a green `Quality gates`. If it is red, fix that before anything else.

## 3. Check what drifts

- **Schedules.** GitHub turns off scheduled workflows after 60 days without activity. In Actions, enable Uptime probe and Scheduled checks again, then run each once. Both must pass ([uptime](uptime-runbook.md)).
- **Cloudflare tokens.** Compare the expiry dates with [the table](maintenance-runbook.md#cloudflare-tokens) and rotate one that is close.
- **Google caps.** Nothing checks them automatically. Compare the console's quota page with the table in [ADR-0039](../adr/0039-zero-cost-guardrails.md) and lower any cap that is higher.
- **GitHub settings.** Secret scanning, push protection, private vulnerability reporting, immutable releases, Dependabot alerts and SHA-pinned Actions are on. CodeQL default setup is off, because `codeql.yml` owns scanning.
- **Station and fare data.** Run the [quarterly check](maintenance-runbook.md#quarterly-station-and-fare-data-check) if one was missed.
- **Updates.** Expect a pile of Renovate pull requests. Merge lockfile and patch updates first, one at a time, each on a green `Quality gates`. Close stale ones; Renovate opens them again.

## 4. Change something

One ticket, one branch, one pull request into `main`: [workflow](../agents/workflow.md). The rules, and the guide for each kind of work, are in [AGENTS.md](../../AGENTS.md).

## 5. Release

Follow the [release steps](deploy-runbook.md#release): check `main`, deploy it, tag it, publish the notes. A deploy waits for your approval and rolls itself back when a check fails. For a problem found later, [roll back by hand](deploy-runbook.md#roll-back-by-hand).

## What usually breaks

- **mise.** An older mise than `min_version` fails with an upgrade message: run `mise self-update`, then `bun run setup`. If a pinned tool was removed upstream, change the pin in `mise.toml`, run `mise lock` and commit both. A Renovate branch that fails on the mise lock needs `mise lock` too.
- **Preview deploys or Scheduled checks fail with a token error.** The Cloudflare token expired: [rotate it](maintenance-runbook.md#cloudflare-tokens).
- **The map or search stops working late in the day.** A daily Google cap is reached, or a key's restrictions changed. Look at the quota page and the key in the Google console. Raise a cap only by the rule in [ADR-0039](../adr/0039-zero-cost-guardrails.md).
