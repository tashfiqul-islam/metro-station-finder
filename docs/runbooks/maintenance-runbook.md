# Maintenance runbook: tokens

Owner procedures. Standing rules: [maintenance](../agents/maintenance.md).

## Cloudflare tokens

Wrangler has no OIDC, so deploys use long-lived tokens. Rotating them on time is the control.

| Token                     | Where                                            | Expiry     | Rotate before |
| ------------------------- | ------------------------------------------------ | ---------- | ------------- |
| preview deploy token      | `preview` environment, `CLOUDFLARE_API_TOKEN`    | 2027-11-04 | 2027-10-21    |
| `metro-production-deploy` | `production` environment, `CLOUDFLARE_API_TOKEN` | 2027-11-05 | 2027-10-22    |

**Alarm.** The `token` job of `.github/workflows/google-quota-drift.yml` (Actions, Scheduled checks) runs `scripts/release/cloudflare-token-check.ts` with the preview token every Monday and on dispatch. It fails when the token is rejected, not `active`, or expires within 14 days, and prints only the days left. Every production deploy runs the same check with the production token before any upload. A failure reaches the owner through GitHub's default Actions failure email; keep it on (GitHub Settings, Notifications, Actions). Keep a calendar reminder 30 days before each expiry.

**Rotate (owner only):**

1. In the Cloudflare dashboard, copy the permission set of the current token. Create the new token with the same set, limited to the one Metro account, expiry about a year out, no IP filter.
2. Replace `CLOUDFLARE_API_TOKEN` in the matching GitHub environment (Settings, Environments). Never put it in a repository secret, a file, an issue or a chat.
3. Verify: dispatch Scheduled checks (preview token) and re-run the `preview` job of an open same-repository pull request; for the production token, run a production deploy. `wrangler deploy --dry-run` makes no API call and proves nothing.
4. Revoke the old token only after step 3 passes.
5. Update the table above in a pull request.

Extending the existing token's expiry is an accepted alternative; then do steps 3 and 5.

Keep `preview` free of required reviewers: a reviewer would stall the alarm and every preview deploy.

## Local tokens

`CLOUDFLARE_API_TOKEN` never lives in the repository folder. Scripts read it from the process environment only.

- Windows (PowerShell 7.1+): `[Environment]::SetEnvironmentVariable("CLOUDFLARE_API_TOKEN", (Read-Host -MaskInput "Cloudflare token"), "User")`, then restart the editor and terminals. Check: `[bool][Environment]::GetEnvironmentVariable("CLOUDFLARE_API_TOKEN","User")` prints `True`.
- Ubuntu: `install -m 600 /dev/null ~/.metro-tokens`, then `read -rs -p "Cloudflare token: " V && printf 'export CLOUDFLARE_API_TOKEN=%q\n' "$V" >> ~/.metro-tokens; unset V`, and source the file from `~/.profile`.
- Remove any `CLOUDFLARE_API_TOKEN=` line from the root `.env`.

`.claude/settings.json` denies agent reads of `.env` files as a second layer; it does not cover a shell `cat`.
