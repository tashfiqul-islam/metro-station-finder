# ADR-0031: Browser support matrix

- Status: Accepted
- Date: 2026-12-13

## Context

Vite's default target moves with each major version. Most riders use Chromium browsers on Android phones.

## Decision

- We support Baseline Widely Available on 2026-01-01, written out: `chrome111`, `edge111`, `firefox114`, `safari16.4` and `ios16.4` (`scripts/build/browser-targets.ts`).
- A newer feature is allowed only when the app works without it. One that would break a task needs a fallback or a change to this ADR.
- The build ships no modulepreload polyfill; the oldest Firefox and Safari then load some files one round trip later.

## Consequences

- The matrix changes only by editing this ADR and `browser-targets.ts` together.
- Firefox 114 to 120 lack `:has()`, so two controls lose their selected style there and still work.
- Safari 16.4 lacks `light-dark()`, so each theme has its own CSS block.
- Revisit when real browser data exists.

Enforced by: `scripts/build/vite-config.test.ts`. Whether a feature is inside the matrix is review only.
