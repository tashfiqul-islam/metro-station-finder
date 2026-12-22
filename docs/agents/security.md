# Security, permissions and location

Read when: touching secrets, coordinates, permissions, external input, response headers, scans or dependency install scripts.

## Rules

- The user's position goes to Google only, never to our Worker, a log or a cache ([ADR-0009](../adr/0009-maps-provider-design.md)). Use only synthetic locations in code, tests, fixtures and evidence.
- Record no secret-bearing URLs. Browser configuration is public: never claim secrecy from a variable name. Specify validation, observable denial and provider failure; no silent catch-and-continue. Never log sensitive inputs. A passing scan is not a security clearance.
- `bun run scan` runs `bun audit` and Gitleaks over the Git index on pre-push and in CI; `bun run scan:history` covers every commit. A secret only in an unstaged or untracked file is not scanned.
- Headers: static assets from `apps/web/public/_headers`, `/api/*` from `hono/secure-headers` in `apps/api/src/app.ts` ([ADR-0011](../adr/0011-security-headers.md)). The CSP is enforced with exact Google hosts. Add a host, `'unsafe-eval'`, `blob:` or inline styles only with the browser message that proves the need, and update `headers.test.ts` in the same PR. `style-src` keeps `'unsafe-inline'` with no hash or nonce; `script-src` never has it. HSTS is `max-age=31536000; includeSubDomains` without `preload`. Pages and API send `Cross-Origin-Opener-Policy: same-origin`. Referrer policy is `strict-origin-when-cross-origin` because the Maps key is referrer-restricted.
- The Maps key is `VITE_GOOGLE_MAPS_API_KEY`: never read or print it. Deploy builds set `METRO_REQUIRE_MAPS_KEY=1`, so a blank key fails the build ([runbook](../runbooks/deploy-runbook.md#maps-key-for-deploy-builds)).
- Service worker ([ADR-0024](../adr/0024-offline-app-shell.md)): `sw.js` handles same-origin GET only, never `/api/*`, another origin or a URL with a query string, so a position or place text is never cached. `/sw.js` is served uncached, and a missing one is a 404.
- Install scripts: the root `package.json` keeps `"trustedDependencies": []`, so no dependency lifecycle script runs. To trust a package, add it there and to `REVIEWED_TRUSTED_DEPENDENCIES` in `scripts/gates/configuration.ts` in one change, run `bun install` and `mise exec -- bun pm untrusted`, re-run build and tests, and give the reason in the PR. Run `bun pm untrusted` whenever dependencies change.
- CodeQL (`codeql.yml`) is required; the `audit` job of `google-quota-drift.yml` repeats the dependency scan weekly. Fix an alert or dismiss it in GitHub with a reason; never edit a workflow to hide one.
- `.claude/settings.json` denies `.env` and `.dev.vars` reads, force push, signing and hook bypasses, release writes, admin merges and GitHub settings writes; its PreToolUse hook blocks `--no-verify`, `core.hooksPath` and `HK_SKIP_STEPS` anywhere in a command, and its Stop hook runs `check:fast`. Prefix rules miss other spellings, so the hard rules still bind. Search code with the Grep tool; shell `grep` or `rg` on `.env` text is denied.
- Agent input rules are in [untrusted input](untrusted-input.md); logging limits are in [observability](observability.md).

## Enforced by

- `scripts/gates/secrets.ts`, `scripts/gates/secrets-index.ts`: a detected secret, an unsafe tracked link or an unreadable index. Fix the content; never widen exclusions.
- `scripts/gates/configuration.ts`: `trustedDependencies` removed or different from the reviewed list.
- `scripts/gates/claude-deny.test.ts`: a removed deny rule, a hook not in `REVIEWED_HOOKS`, or an extra key.
- `e2e/offline-shell.e2e.ts`, `apps/web/src/sw/*.test.ts`: the worker caching `/api/*` or a query string.
- `apps/api/src/security-headers.test.ts`, `apps/web/src/headers.test.ts`, `e2e/headers.e2e.ts`: a changed header policy.

## Read more

- [ADR-0004](../adr/0004-supply-chain-and-ci-policy.md), [SECURITY.md](../../SECURITY.md).
