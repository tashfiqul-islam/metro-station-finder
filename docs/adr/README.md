# Architecture decisions

The decisions in force, by topic. Each reads as it stands today; Git keeps the history. A new one copies [the template](0000-template.md) and takes the next number. A decision that no longer applies is deleted, and its number is never reused (gone or never used: 0005, 0007, 0010, 0020, 0023, 0029).

## Foundation and code layout

- [0001 Foundation baseline](0001-foundation-baseline.md): Bun and mise, TypeScript 7, Hono on a Worker, React and Vite, a pure core.
- [0002 Runtime topology](0002-runtime-topology.md): one Worker serves the app and the API from one origin.
- [0003 Contracts](0003-contracts.md): every network shape is a strict Valibot schema.
- [0014 Language level](0014-language-level-and-worker-types.md): ES2025 for scripts and the Worker, ES2022 for what reaches a browser.
- [0015 tsconfig structure](0015-tsconfig-structure.md): one shared base and one solution file, no config package.
- [0018 Where core runs](0018-where-core-runs.md): stations and fares are computed in the browser.

## Maps, privacy, security and cost

- [0009 Maps provider](0009-maps-provider-design.md): Google Maps from the browser; the position never reaches our Worker.
- [0011 Security headers](0011-security-headers.md): an enforcing CSP and one set of security headers.
- [0039 Zero-cost guardrails](0039-zero-cost-guardrails.md): daily quota caps keep every month free.
- [0041 Dhaka service area](0041-dhaka-service-area.md): one area for every location result, and one audience.

## API

- [0013 Error format](0013-api-error-format.md): one error envelope with a closed set of codes.
- [0019 Web vitals](0019-telemetry-endpoint.md): three measurements, five fields, nothing else.

## Web app

- [0021 Styling](0021-design-foundation-styling.md): plain CSS and design tokens.
- [0022 Nearby screen](0022-nearby-screen-one-lazy-boundary.md): one lazy boundary and a WAI-ARIA station picker.
- [0024 Offline shell](0024-offline-app-shell.md): a small hand-written service worker.
- [0025 Map labels](0025-phone-map-fixed-size-labels.md): labels and pins keep their size on screen.
- [0028 Screens](0028-screen-composition.md): the History API, typed URLs and one storage module.
- [0030 One map](0030-persistent-map-layer-and-app-maps-provider.md): one map and one Maps provider for every screen.
- [0031 Browser support](0031-browser-support-matrix.md): the oldest browsers we support.
- [0034 Command palette](0034-command-palette.md): a modal dialog on Ctrl+K.
- [0040 404 page](0040-real-404-page.md): an unknown path is a real 404.
- [0042 Directions](0042-directions-view-and-map-layout.md): Nearby works as Google Maps does.

## Performance

- [0032 React Compiler](0032-react-compiler-skip-gate.md): the build fails when the compiler skips a function.
- [0035 Bundle limits](0035-bundle-limits-from-a-performance-target.md): two JavaScript budgets, changed only here.
- [0036 Home screen preload](0036-slow-4g-lcp-home-screen-preload.md): first paint within 2,500 ms on slow 4G.
- [0037 Prerender](0037-prerender-home-screen-and-hydrate.md): every page is built as HTML and hydrated.

## Testing

- [0016 Test runner](0016-test-runner.md): Vitest for the product, Bun for `scripts/`.
- [0017 Browser tests](0017-browser-test-tool.md): Playwright only.
- [0033 Coverage](0033-full-coverage.md): 100 percent in every file, on every measure the tool reports.

## Delivery and workflow

- [0004 Supply chain and CI](0004-supply-chain-and-ci-policy.md): exact pins at least three days old, and least privilege.
- [0006 Preview](0006-cloudflare-preview.md): one preview Worker per pull request.
- [0008 One integration branch](0008-default-branch-switch.md): everything targets `main`; the legacy app is an archive.
- [0012 Production deploy](0012-production-deploy.md): approved, staged, smoked and rolled back on failure.
- [0026 Tracker](0026-github-tracker.md): tickets are GitHub issues in a separate repository.
- [0027 Releases](0027-github-native-releases.md): the owner tags and publishes by hand.
- [0038 Pull requests](0038-right-sized-pr-workflow.md): independent review for product changes only.
