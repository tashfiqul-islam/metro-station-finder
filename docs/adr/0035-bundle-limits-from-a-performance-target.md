# ADR-0035: Two bundle limits, set by a performance target

- Status: Accepted
- Date: 2026-12-15

## Context

A limit that is raised whenever a feature needs room records size; it does not protect load time. The target is a largest contentful paint (LCP) of 2,500 ms on a slow 4G phone.

## Decision

- `bun run bundle:check` holds two budgets (`scripts/gates/bundle-budget.ts`):

  | Budget                                      | Raw bytes | Gzip bytes |
  | ------------------------------------------- | --------- | ---------- |
  | First-visit JavaScript                      | 250,000   | 80,000     |
  | All JavaScript, the offline worker included | 475,000   | 169,000    |

- A limit changes only in a pull request that changes this ADR and names the performance reason. "It no longer fits" is not a reason.
- The first-visit limit is never raised while the measured slow 4G LCP misses 2,500 ms.
- No press waits on a download. The entry draws the sheet and the theme button; what they do loads with the route table, which every page needs before it becomes interactive.

## Consequences

- React takes most of the first visit, so new first-visit code must replace old bytes.
- If the route table cannot load, the page offers a reload, and the sheet and theme button do not respond.
- Fonts and Google's scripts are not counted. Revisit when real-user LCP data is large enough to use.

Enforced by: `bun run bundle:check`, `scripts/gates/bundle-budget.test.ts` and `e2e/web-vitals-lab.e2e.ts`.
