# Production deploy runbook, part 3: vitals rate limit, Maps key

Part 3 of the [deploy runbook](deploy-runbook.md). It holds sections 9 and 10, both owner-only. Set `$R` as in [part 1](deploy-runbook-setup.md). Every write below is an owner action; an agent runs only the read-only checks in steps 5 (settings check), 6 and 9 (verification A).

## 9. Rate-limit the vitals endpoint (METRO-174, Cloudflare write, owner only)

`POST /api/vitals` accepts anonymous beacons and every one is a Worker request and a log line ([ADR-0019](../adr/0019-telemetry-endpoint.md)). No rate-limiting rule exists yet. An agent never creates it; the owner does it in the dashboard.

What the Free plan allows (Web-verified 2026-12-13, [Cloudflare rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/) availability table, and its [create-in-dashboard](https://developers.cloudflare.com/waf/rate-limiting-rules/create-zone-dashboard/) page): one rule per zone; counting period fixed at 10 seconds; mitigation timeout fixed at 10 seconds; the action runs for the mitigation period; the only counting characteristic is the client IP; expression fields are Path and Verified Bot; no custom response body. The account is on Workers Free and the zone on Free Website, so these limits apply. Not claimed here because the pages do not state it: that the Free plan offers the Block action (dashboard check), and that the Starts-with operator is offered on Path (use Contains if not).

What that can and cannot do. It caps one IP at the threshold per 10 seconds and blocks that IP for the next 10. It does not stop a flood spread over many IPs, and it uses the zone's only free rule, so no second rule (for example for `/api/*`) can be added without a paid plan. A block happens before the Worker runs (Inferred from the WAF running ahead of Workers; not tested here), so blocked beacons should not count as Worker requests. Phones behind a shared carrier address can share an IP, so the threshold is deliberately loose.

Create it (Cloudflare dashboard, zone `metro-station-finder.com`, Security, Security rules, Create rule, Rate limiting rules):

- Name: `vitals per-IP limit`
- Expression (edit as expression): `starts_with(http.request.uri.path, "/api/vitals")`
- Characteristics: IP (the only choice on Free)
- Requests: `30` per `10 seconds`. A page view sends at most three reports (LCP, INP, CLS), so 30 allows about ten page views from one address within 10 seconds.
- Action: Block, duration 10 seconds (the only duration on Free)

Percent-encoding caveat (ADR-0019): the route answers `/api/%76itals` as `/api/vitals`, so a rule that only matched the literal path could be bypassed. Cloudflare's URL normalization of incoming URLs is on by default with the RFC 3986 type and runs before WAF custom rules, Workers and Access; whether it also runs before rate limiting rules is Unverified (the pages name the others, not rate limiting). Do not assume it: run check C below. If the encoded path is not limited, tell the CTO; the Free plan has no field that decodes the path.

Verification. Only A is read-only: it reads the rule from Cloudflare. B and C are not: each sends 60 real GET requests from your address at once, which the Worker answers 405 (nothing is stored), and when the rule works Cloudflare really blocks your own IP for 10 seconds (429). The owner runs B and C, not an agent, and only after the rule exists:

A. The rule exists and is enabled. Use a token with only "Zone, Zone WAF, Read" in `$env:CF_READ_TOKEN`, and the zone id from the dashboard overview:

```powershell
$Z = "<zone id>"
curl.exe -s -H "Authorization: Bearer $env:CF_READ_TOKEN" "https://api.cloudflare.com/client/v4/zones/$Z/rulesets/phases/http_ratelimit/entrypoint" | ConvertFrom-Json | ForEach-Object { $_.result.rules | Select-Object description, expression, action, enabled, ratelimit | ConvertTo-Json -Depth 5 }
```

Expect one rule with the expression above, `action` `block`, `enabled` true and `ratelimit` with `period` 10, `requests_per_period` 30, `mitigation_timeout` 10.

B. It blocks the plain path. Sixty parallel requests inside one window; expect both `405` (the Worker) and `429` (Cloudflare) in the counts. Wait 15 seconds afterwards before check C:

```powershell
1..60 | ForEach-Object -Parallel { curl.exe -s -o NUL -w "%{http_code}" "https://metro-station-finder.com/api/vitals" } -ThrottleLimit 60 | Group-Object | Select-Object Name, Count
```

C. It blocks the encoded path (the caveat). Same command with `/api/%76itals`; expect `429` among the answers. Only `405` means the rule can be bypassed:

```powershell
1..60 | ForEach-Object -Parallel { curl.exe -s -o NUL -w "%{http_code}" "https://metro-station-finder.com/api/%76itals" } -ThrottleLimit 60 | Group-Object | Select-Object Name, Count
```

Rollback: in the same dashboard page disable or delete the rule. Nothing else depends on it.

## 10. Maps key for deploy builds (planning#173, owner only)

The Maps key is baked into the bundle at build time as `VITE_GOOGLE_MAPS_API_KEY` ([ADR-0009](../adr/0009-maps-provider-design.md)). It is public once built; its safety is the referrer and API restrictions set on it in Google, never secrecy. Each deploy build reads the secret of its own GitHub environment and passes it to the build step only (never workflow or job `env`, never a repository secret):

| Build                                                                                    | Environment  | Secret name                | Key                                                                                                                                                        |
| ---------------------------------------------------------------------------------------- | ------------ | -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production deploy (`production-deploy.yml`, step "Build with the default configuration") | `production` | `VITE_GOOGLE_MAPS_API_KEY` | production key: referrers `https://metro-station-finder.com/*` and `https://www.metro-station-finder.com/*`; Maps JavaScript, Places (New) and Routes only |
| Preview (`quality.yml`, job `preview`, step "Build the preview environment")             | `preview`    | `GOOGLE_MAPS_API_KEY`      | the dev key                                                                                                                                                |

```powershell
gh secret set VITE_GOOGLE_MAPS_API_KEY --env production --repo $R      # paste the value at the prompt
gh secret set GOOGLE_MAPS_API_KEY --env preview --repo $R              # paste the value at the prompt
gh secret list --env production --repo $R                              # read-only: names and dates, never values
gh secret list --env preview --repo $R
```

Rotate = replace the environment secret with the same command, then rebuild: a production key change takes effect with the next deploy (push a new stable tag or dispatch from `main`), a preview key change with the next push to a pull request. Revoke the old key in the Google console only after the new deploy's smoke is green. Create keys and set restrictions in the Google console yourself; an agent never does.

Fail closed (both layers need the secret to exist):

- The deploy build steps set `METRO_REQUIRE_MAPS_KEY=1`. With it, `vite build` fails when the key is missing or blank (`scripts/build/maps-key.ts`). Without it (the Quality build, `bun run smoke`, local builds) a missing key stays allowed, because those builds have none. The Cloudflare token is never in the build step; the Maps key is never in a Wrangler step.
- `node scripts/release/production.ts smoke` loads the page's `/assets/*.js` scripts and modulepreload chunks and fails unless one holds a string shaped like a Google API key (`AIza` and 35 URL-safe characters). It never prints the key or any script text. A key of another shape would fail it; update the pattern in `scripts/release/preview.ts` if Google changes the format.
- A missing secret reaches the build as an empty string, so the build fails before any upload (Context7-verified against docs.github.com, 2026-12-13: an unset secret expands to an empty string). The preview deploy is a same-repository, non-bot pull request job (ADR-0006, METRO-47), so a fork run never gets the `preview` secrets; the job is outside the required aggregate, so a missing preview key does not block merges.
