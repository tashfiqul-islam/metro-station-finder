# ADR-0017: Browser test tool stays Playwright Test

- Status: Accepted
- Date: 2026-11-06

## Context

Browser tests run on Playwright Test (`playwright.config.ts`, `e2e/*.e2e.ts`) with axe-core through `@axe-core/playwright`, ARIA snapshots, header and CSP checks, a shuffled order with a printed seed and `retries: 0`. The question was whether WebdriverIO beats it for one web app that may later get native Android and iOS apps. A spike found no speed gain, no ARIA snapshot matcher, an official axe adapter that does not support the current WebdriverIO major, uncertain Linux WebKit coverage, and about 60 times more installed packages. WebdriverIO's real strength is Appium for native apps, and none exists.

## Decision

- Playwright Test is the only browser test tool. No migration to WebdriverIO and no second tool against the web app.
- No WebdriverIO or Appium now. If a native Android or iOS app is approved, a device lane is decided in its own ADR, beside Playwright, after a spike on a real device.
- No browser check is weakened to fit a tool. Any future change keeps axe (WCAG 2.2 AA tags plus best-practice), ARIA snapshots, header and CSP checks, the Chromium, Firefox, WebKit and mobile matrix, `retries: 0` and the printed shuffle seed.

## Consequences

- One vendor's runner. Playwright's WebKit is a patched WebKit, not Safari; real Safari and real-device checks remain a gap.
- Playwright's own Android support is experimental and it has no iOS, so it is not a native plan either.
- Revisit when WebdriverIO ships an ARIA snapshot matcher and a maintained axe adapter for its current major, when a native app is approved, or when Playwright support for a needed browser lapses.

Enforced by: `bun run smoke` and the hosted build and smoke job; no check forbids adding another browser tool (review only).
