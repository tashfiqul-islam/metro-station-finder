# ADR-0006: Per-pull-request Cloudflare preview

- Status: Accepted
- Date: 2026-11-03

## Context

Reviewers need a live URL that serves exactly the commit they review. The job holds a Cloudflare token, so it must never run fork or bot code, and must not block merges when Cloudflare is down.

## Decision

- One Worker per pull request, `metro-station-finder-pr-<number>`, built with `CLOUDFLARE_ENV=preview` and deployed by the gated `preview` job in `.github/workflows/quality.yml` after `checks` and `build` pass. `.github/workflows/preview-cleanup.yml` deletes it when the pull request closes.
- Only the `preview` environment of `apps/api/wrangler.jsonc` enables `workers_dev`; it sets `preview_urls: false` and has its own rate-limit namespace. Production stays off workers.dev.
- Same-repository, non-bot pull requests only. The Cloudflare token and the dev Maps key exist only as secrets of the `preview` GitHub environment; the Maps key reaches the build step only.
- The job proves the URL serves the checked commit through the `x-preview-sha` response header, exercises `wrangler rollback`, and smokes the preview again after it.
- The job is outside the `Quality gates` aggregate, and is skipped with build when the `changes` job reports no product change ([quality gates](../agents/quality-gates.md)).
- Logging is one allow-listed JSON line per request with a request id; no query string, header or error message is logged ([observability](../agents/observability.md)).

## Consequences

- A Cloudflare outage or an expired token turns the preview job red but does not block merges.
- A missed cleanup leaves an orphan Worker to delete by hand.
- The production deploy ([ADR-0012](0012-production-deploy.md)) reuses the smoke in `scripts/release/preview.ts`.

Enforced by: `scripts/release/preview-workflow.test.ts` and `scripts/release/preview.test.ts`.

## Amendments

- 2026-12-22, planning#328: the preview is skipped for every non-product change, not only docs and editor settings.
