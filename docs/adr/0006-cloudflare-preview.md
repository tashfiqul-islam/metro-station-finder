# ADR-0006: Per-pull-request Cloudflare preview

- Status: Accepted
- Date: 2026-11-03

## Context

A reviewer needs a live URL that serves exactly the commit under review. The job holds a Cloudflare token, so it must never run fork or bot code, and a Cloudflare outage must not block a merge.

## Decision

- Each pull request gets its own Worker, `metro-station-finder-pr-<number>`, deployed by the `preview` job of `.github/workflows/quality.yml` after `checks` and `build`. `.github/workflows/preview-cleanup.yml` deletes it when the pull request closes.
- Only same-repository pull requests by a person get one, and only when the change can affect the product.
- Only the `preview` environment of `apps/api/wrangler.jsonc` is reachable on workers.dev. The preview token and the development Maps key are secrets of the `preview` GitHub environment; the Maps key reaches the build step only.
- The job proves the served commit through the `x-preview-sha` header, practises a `wrangler rollback`, and smokes the preview again.
- The job is outside the `Quality gates` result.

## Consequences

- An outage or an expired token turns the preview job red but does not block a merge.
- A missed cleanup leaves a Worker to delete by hand.

Enforced by: `scripts/release/preview-workflow.test.ts` and `scripts/release/preview.test.ts`.
