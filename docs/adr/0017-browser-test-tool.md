# ADR-0017: Playwright Test is the only browser test tool

- Status: Accepted
- Date: 2026-11-06

## Context

The app is one web app that may later get native apps. A trial of WebdriverIO, whose strength is native apps, showed no gain in speed, no ARIA snapshots and no axe adapter for its current version.

## Decision

- Playwright Test is the only browser test tool. No second tool tests the web app.
- If a native app is approved, its device tests get their own ADR.
- No browser check is weakened to fit a tool: axe (WCAG 2.2 AA and best practice), ARIA snapshots, header and CSP checks, Chromium, Firefox, WebKit and a phone viewport, no retries, and a printed shuffle seed all stay.

## Consequences

- Playwright's WebKit is not Safari, so real Safari and real devices are checked by hand.
- Revisit when a native app is approved or Playwright drops a browser we need.

Enforced by: `bun run smoke` and the hosted build and smoke jobs.
