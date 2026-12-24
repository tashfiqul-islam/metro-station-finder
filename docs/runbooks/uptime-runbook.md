# Uptime probe runbook

Log rules: [observability](../agents/observability.md). Rollback: [deploy runbook](deploy-runbook.md#roll-back-by-hand). Commands use `$R = "tashfiqul-islam/metro-station-finder"`.

## The probe

`.github/workflows/uptime-probe.yml` asks for a run every 30 minutes (:07 and :37). GitHub delays and drops scheduled runs, so expect only a few a day, hours apart. Each run sends two `curl` requests with no secret, no checkout and no token permission:

1. `GET /` must be 200 `text/html` with a non-empty CSP, `X-Content-Type-Options: nosniff` and the HSTS value of `apps/web/public/_headers`: the static site answers with its security headers.
2. `GET /api/uptime-probe-does-not-exist` with the `x-request-id` `uptime-probe-<run id>-<attempt>` must be 404 and echo that id: the Worker answers.

Each request has a 10 s limit; a redirect fails the status check. Failures print one fixed message, never a body or header value. The other headers are covered by the tests in [ADR-0011](../adr/0011-security-headers.md).

- The target is the repository variable `PRODUCTION_URL` (origin only, shared with the deploy). A dispatch may pass `base-url` instead.
- With the variable unset, scheduled runs show Skipped, raise no alarm and count for nothing.
- Dispatch: `gh workflow run uptime-probe.yml --repo $R --ref main`. Pass `-f base-url=<origin>` to probe another origin.
- A failure reaches the owner through GitHub's default Actions failure email. No pager exists.

## Monthly check

GitHub disables schedules after 60 days without repository activity. Once a month:

```powershell
gh run list --repo $R --workflow uptime-probe.yml --event schedule --limit 1 --json conclusion,createdAt
```

The newest run must be `success` and less than a day old. `skipped` means `PRODUCTION_URL` is missing; no recent run means schedules stopped: `gh workflow enable uptime-probe.yml --repo $R`, then dispatch once.

## SLO

99.5 percent of executed runs in a calendar month pass (skipped runs excluded). GitHub runs only some of the scheduled probes, so in a month with fewer than 200 runs a single failure misses the target: treat every failure as worth a look. The probe can miss a short outage. It checks reachability and headers from GitHub's network, not the station search.

## Triage

1. Open the failed run. Note the message and the line `x-request-id sent to the API route: uptime-probe-...`.
2. Pick the row:

| Message                                             | Meaning                                                              | First check                                                                              |
| --------------------------------------------------- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| base URL must be a bare https origin                | configuration                                                        | `PRODUCTION_URL` or the dispatch input                                                   |
| GET / not 200 text/html, or no CSP, nosniff or HSTS | site unreachable, a redirect, or static assets or `_headers` changed | the site in a browser; Cloudflare status; the last production deploy run; redirect rules |
| Unknown API route did not return 404 with the id    | Worker code or routing changed                                       | step 3, then `apps/api/src/app.ts`                                                       |

3. In the Cloudflare dashboard, open the Worker's Logs and filter `requestId` on the printed id. A healthy request is one line with status 404. A 5xx or an `event` `error` line shows the app failed. No line means the request never reached the app. Logs keep 3 to 7 days.
4. If the last deploy is the likely cause, roll back first, then investigate. Dispatch the probe to confirm recovery.
