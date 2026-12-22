# Uptime probe runbook

Log rules: [observability](../agents/observability.md). Rollback: [deploy runbook](deploy-runbook.md#roll-back-by-hand). Commands use `$R = "tashfiqul-islam/metro-station-finder"`.

## The probe

`.github/workflows/uptime-probe.yml` runs `bun scripts/release/uptime-probe.ts` every 30 minutes (:07 and :37) with no secret and `contents: read`. It makes two requests:

1. `GET /` must be 200 `text/html` with the security headers of `apps/web/public/_headers` and a non-empty CSP.
2. `GET /api/uptime-probe-does-not-exist` with a generated `x-request-id` must be the 404 error envelope, echo that id and carry the API security headers.

Each request has a 10 s limit; redirects fail. Failures print one fixed message, never a body or header value.

- The target is the repository variable `PRODUCTION_URL` (origin only, shared with the deploy). A dispatch may pass `base-url` instead.
- With the variable unset, scheduled runs show Skipped, raise no alarm and count for nothing.
- Dispatch: `gh workflow run uptime-probe.yml --repo $R --ref main`. By hand: `bun scripts/release/uptime-probe.ts <origin>`.
- A failure reaches the owner through GitHub's default Actions failure email. No pager exists.

## Monthly check

GitHub disables schedules after 60 days without repository activity. Once a month:

```powershell
gh run list --repo $R --workflow uptime-probe.yml --event schedule --limit 1 --json conclusion,createdAt
```

The newest run must be `success` and under 2 hours old. `skipped` means `PRODUCTION_URL` is missing; no recent run means schedules stopped: `gh workflow enable uptime-probe.yml --repo $R`, then dispatch once.

## SLO

99.5 percent of executed runs in a calendar month pass (skipped runs excluded). That is about 7 failed runs a month (6 in February); the next one breaches. It allows about 3.6 hours, enough for a bad deploy found and rolled back the same day. A failed run counts as 30 minutes, which is coarse in both directions. The probe checks reachability and headers from GitHub's network, not the station search.

## Triage

1. Open the failed run. Note the message and the line `x-request-id sent to the API route: uptime-probe-...`.
2. Pick the row:

| Message                                                  | Meaning                             | First check                                               |
| -------------------------------------------------------- | ----------------------------------- | --------------------------------------------------------- |
| no base URL / not a bare https origin                    | configuration                       | `PRODUCTION_URL` or the dispatch input                    |
| timed out / could not connect                            | Worker, DNS or TLS unreachable      | the site in a browser; Cloudflare status; Workers Metrics |
| got a redirect                                           | a redirect rule or domain change    | the custom domain and redirect rules                      |
| GET / not 200 / not text/html / missing a header         | static assets or `_headers` changed | the last production deploy run                            |
| API route not 404 / no envelope / id not echoed / header | Worker code or routing changed      | step 3, then `apps/api/src/app.ts`                        |

3. In the Cloudflare dashboard, open the Worker's Logs and filter `requestId` on the printed id. A healthy request is one line with status 404. A 5xx or an `event` `error` line shows the app failed. No line means the request never reached the app. Logs keep 3 to 7 days.
4. If the last deploy is the likely cause, roll back first, then investigate. Dispatch the probe to confirm recovery.
