# ADR-0035: Bundle limits change only by ADR; no first-visit raise while LCP misses its target

- Status: Accepted
- Date: 2026-12-15
- Supersedes: ADR-0029 (deleted; in git history)
- Amends: ADR-0024 (the worker bucket), ADR-0036 (decision 3, the Home screen preload bucket)

## Context

Bundle limits had been raised to each feature's measured size, so they recorded size rather than bounding load time. The performance target is the Core Web Vitals "good" LCP, 2,500 ms (`LCP_LIMIT_MS` in `scripts/smoke/vitals-lab.ts`), measured on Lighthouse's DevTools Slow 4G preset. React and react-dom alone are about 218,000 raw bytes of the first-visit JS limit. The per-chunk bucket model of ADR-0029 added tooling that did not stop real harm, so planning#321 deleted it.

## Decision

- `bun run bundle:check` (`scripts/gates/bundle-budget.ts`) holds two budgets: the first-visit JS at 250,000 raw / 80,000 gzip, and the total JS, every built `.js` file once, at 475,000 raw / 169,000 gzip (measured size plus 15 percent).
- A limit changes only in a pull request that adds an ADR, or an amendment, naming the performance reason. "It no longer fits" is not a reason.
- The first-visit limit is never raised while the measured throttled LCP misses 2,500 ms.
- The gate fails closed when `index.html` loads a head script the build lacks, or the app registers `/sw.js` and the build has none.
- The theme button and the sheet drag stay in the entry, because a press would otherwise wait on a fetch. The palette launcher is lazy ([ADR-0034](0034-command-palette.md)).

## Consequences

- First-visit growth must cut bytes; React leaves little room.
- A lazy screen can grow inside the total budget without a per-screen signal, and a route can add first-visit bytes unnoticed until the aggregate fills.
- Fonts and third-party scripts are not counted. Revisit when real-user p75 LCP from `/api/vitals` exists.

Enforced by: `scripts/gates/bundle-budget.test.ts`, `bun run bundle:check`, `e2e/web-vitals-lab.e2e.ts`.

## Amendments

- 2026-12-22, planning#321: two budgets, first-visit JS and total JS, replace the per-chunk buckets.
