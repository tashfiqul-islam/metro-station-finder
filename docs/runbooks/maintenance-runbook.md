# Maintenance runbook: tokens and data

Owner procedures. Standing rules: [maintenance](../agents/maintenance.md).

## Quarterly station and fare data check

Riders trust the fare and the station list. Nothing alerts when DTCA or DMTCL change them, so check by hand in the first week of January, April, July and October, and once more in the week a new section opens.

**Last check:** 2026-12-23 (planning#360). Next: first week of April 2027, and when the Kamalapur trial runs start (reported for February 2027).

**What to check, and where.** Official sources first; Bangladeshi national press (BSS, Dhaka Tribune, The Business Standard) only for opening dates that no official page gives yet. Fare guide sites and Wikipedia are leads, never evidence.

| Check                                | Source                                                                                                                                              | Current value                                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Fare notice in force                 | DMTCL, menu "ভাড়ার তালিকা/ ভাড়া আদায় নির্দেশিকা": [fare page](https://dmtcl.gov.bd/pages/static-pages/6922df5a933eb65569e2169f); [DTCA](https://dtca.gov.bd) | DTCA notice of 8 September 2022: BDT 5 per km, minimum 20, maximum 100                            |
| Card (MRT Pass, Rapid Pass) discount | Same page, "ভাড়া আদায় নির্দেশিকা" (fare collection guideline); [Rapid Pass](https://rapidpass.com.bd/en)                                                 | 10% off the single-journey fare                                                                   |
| Concessions                          | Same page, special-needs fare table                                                                                                                 | 25% off single-journey tickets for people aged 65+ and people with disabilities, from 25 May 2026 |
| Stations open                        | [DMTCL](https://dmtcl.gov.bd), Line 6 station page and notices; press for the opening date                                                          | 16 stations, Uttara North to Motijheel; Kamalapur not open                                        |

**How to check.**

1. Open each source. Note the notice title, its memo number or date, and the read date.
2. Download each linked PDF and compare it with the app. The fare matrix in `packages/core/src/stations/dataset.ts` must equal the official table cell by cell. The official table already has a Kamalapur row and column; ignore them until Kamalapur opens.
3. Search the press for "metro rail fare" and "Kamalapur metro" since the last check.

**What to change.**

- Nothing changed: update **Last check** above in a docs pull request.
- A fare, discount, concession or station changed: do not edit the data in the check itself. File a ticket in `metro-station-finder/planning` with each source URL, the notice date, the read date and the cells or stations that differ. The fix changes `packages/core/src/stations/dataset.ts`, its `datasetProvenance`, and [the evidence](../evidence/dhaka-mrt-line-6.md).

**How to cite.** In the pull request and the evidence file, cite each fact as: publisher, document title, notice date, URL, read date (ISO 8601), and Primary (DTCA or DMTCL) or Secondary (press). A fact found only in a guide site is Unverified.

## Cloudflare tokens

Wrangler has no OIDC, so deploys use long-lived tokens. Rotating them on time is the control.

| Token                     | Where                                            | Expiry     | Rotate before |
| ------------------------- | ------------------------------------------------ | ---------- | ------------- |
| preview deploy token      | `preview` environment, `CLOUDFLARE_API_TOKEN`    | 2027-11-04 | 2027-10-21    |
| `metro-production-deploy` | `production` environment, `CLOUDFLARE_API_TOKEN` | 2027-11-05 | 2027-10-22    |

**Alarm.** The `token` job of `.github/workflows/scheduled-checks.yml` (Actions, Scheduled checks) runs `scripts/release/cloudflare-token-check.sh` with the preview token every Monday and on dispatch. It fails when the token is rejected, not `active`, or expires within 14 days, and prints only the days left. Every production deploy runs the same check with the production token before any upload. A failure reaches the owner through GitHub's default Actions failure email; keep it on (GitHub Settings, Notifications, Actions). Keep a calendar reminder 30 days before each expiry.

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
