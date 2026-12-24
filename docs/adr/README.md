# Architecture decisions

Current decisions only, grouped by topic. Each ADR follows [the template](0000-template.md): status, date, optional relation lines (`Supersedes`, `Superseded in part by`, `Amends`, `Amended by`), Context, Decision, Consequences ending in `Enforced by`, and optional dated Amendments. A fully superseded ADR is deleted and stays in git history; its number is never reused. Missing numbers: 0005, 0007, 0020, 0023 and 0029 were superseded and deleted; 0010 was never used. A new ADR takes the next number.

## Foundation and code layout

| ADR                                                            | Decision                                                                                           |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| [0001 Foundation baseline](0001-foundation-baseline.md)        | Bun and mise, TypeScript 7, Hono on a Worker, React and Vite; the tracker part is ADR-0026's.      |
| [0002 Runtime topology](0002-runtime-topology.md)              | One Worker serves the SPA assets and the API from one origin through `@cloudflare/vite-plugin`.    |
| [0003 Contracts](0003-contracts.md)                            | Every network shape is a strict Valibot schema in `@metro/contracts`; the web imports types only.  |
| [0014 Language level](0014-language-level-and-worker-types.md) | Target and lib set per project; Workers types from one source.                                     |
| [0015 tsconfig structure](0015-tsconfig-structure.md)          | One root base config reached by relative `extends`, a solution `tsconfig.json`, no config package. |
| [0018 Where core runs](0018-where-core-runs.md)                | `@metro/core` and its dataset run in the browser; the API keeps only what needs a server.          |

## Maps, privacy, security and cost

| ADR                                                       | Decision                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| [0009 Maps provider](0009-maps-provider-design.md)        | Google Maps from the browser, loaded on first need; the position never reaches our Worker.       |
| [0011 Security headers and CSP](0011-security-headers.md) | `_headers` and the Worker set an enforcing CSP and the security headers; no inline script.       |
| [0039 Zero-cost guardrails](0039-zero-cost-guardrails.md) | Google daily quota caps are the spending limit, each at most the free monthly allowance over 31. |
| [0041 Dhaka service area](0041-dhaka-service-area.md)     | One Dhaka box in core restricts place search and gates every location result.                    |

## API

| ADR                                                   | Decision                                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [0013 API error format](0013-api-error-format.md)     | One `{ error: { code, message } }` envelope with a closed code set and a compatibility rule. |
| [0019 Telemetry endpoint](0019-telemetry-endpoint.md) | LCP, INP and CLS go to `POST /api/vitals` as a five-field strict payload, nothing else.      |

## Web app and UI

| ADR                                                                               | Decision                                                                                  |
| --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [0021 Styling](0021-design-foundation-styling.md)                                 | Plain CSS with design tokens; screens load lazily.                                        |
| [0022 Nearby screen](0022-nearby-screen-one-lazy-boundary.md)                     | The Nearby screen is one lazy boundary; the station picker is a WAI-ARIA combobox.        |
| [0024 Offline app shell](0024-offline-app-shell.md)                               | A small hand-written service worker precaches the shell, with a kill switch.              |
| [0025 Phone map labels](0025-phone-map-fixed-size-labels.md)                      | The map spans the screen above the sheet; labels and pins keep a fixed on-screen size.    |
| [0028 Screen composition](0028-screen-composition.md)                             | Screens on the History API with kept screens, typed URL params and one storage seam.      |
| [0030 Map layer and provider](0030-persistent-map-layer-and-app-maps-provider.md) | One persistent map layer and one app-level Maps provider, fed by typed overlays.          |
| [0031 Browser support](0031-browser-support-matrix.md)                            | Baseline Widely Available on 2026-01-01, as an explicit target matrix.                    |
| [0034 Command palette](0034-command-palette.md)                                   | An inert-page modal with one global shortcut and a fixed list of actions.                 |
| [0040 Real 404 page](0040-real-404-page.md)                                       | Unknown page paths get a static 404 page with a real 404 status.                          |
| [0042 Directions view](0042-directions-view-and-map-layout.md)                    | Nearby is map-first: Google Maps-style directions, with Car in Compute Routes Essentials. |

## Performance

| ADR                                                                   | Decision                                                                                |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [0032 React Compiler gate](0032-react-compiler-skip-gate.md)          | The build fails when the compiler skips a function; Babel held on 7.x.                  |
| [0035 Bundle limits](0035-bundle-limits-from-a-performance-target.md) | Two JS budgets that change only by ADR; no first-visit raise while LCP misses 2,500 ms. |
| [0036 Home screen preload](0036-slow-4g-lcp-home-screen-preload.md)   | Preload the home screen and draw the first screen without its lazy boundary.            |
| [0037 Prerender home](0037-prerender-home-screen-and-hydrate.md)      | Prerender the home screen at build time and hydrate it.                                 |

## Testing

| ADR                                                           | Decision                                                                                |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| [0016 Test runner](0016-test-runner.md)                       | Vitest for packages, the Worker (workerd) and the web app (happy-dom); Bun for scripts. |
| [0017 Browser test tool](0017-browser-test-tool.md)           | Playwright Test is the only browser test tool.                                          |
| [0033 Coverage](0033-coverage-domain-full-floor-elsewhere.md) | 100% coverage for the domain, a floor elsewhere.                                        |

## Supply chain, tickets and review

| ADR                                                            | Decision                                                                                  |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| [0004 Supply chain and CI](0004-supply-chain-and-ci-policy.md) | Exact pins at least three days old, no install scripts, linted least-privilege workflows. |
| [0026 GitHub tracker](0026-github-tracker.md)                  | Tickets are issues in `metro-station-finder/planning` on the Metro project.               |
| [0038 Pull request workflow](0038-right-sized-pr-workflow.md)  | Independent review only for app, package and e2e changes; one review record format.       |

## Delivery and releases

| ADR                                                           | Decision                                                                           |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| [0006 Cloudflare preview](0006-cloudflare-preview.md)         | One gated preview Worker per same-repository pull request, deleted when it closes. |
| [0008 Default branch](0008-default-branch-switch.md)          | `main` is the only integration branch; the legacy app stays on `legacy-master`.    |
| [0012 Production deploy](0012-production-deploy.md)           | Tag-triggered, approval-gated staged rollout with smoke and automatic rollback.    |
| [0027 GitHub-native releases](0027-github-native-releases.md) | The owner tags and releases by hand; no release automation.                        |
