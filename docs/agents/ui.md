# UI and accessibility

Read when: building or changing components in `apps/web/src`, interaction, focus, error copy or accessibility checks.

## Rules

- Inspect the affected components first. For existing journeys and domain terms read [parity](../product/feature-parity.md) and the [glossary](../product/glossary.md); do not invent behavior from planned architecture.
- Specify loading, empty, success, failure and recovery states, keyboard and focus behavior, labels, screen-reader feedback and responsive checks for each UI slice. Keep geographic station selection and provider walking-route distance distinct.
- The target is WCAG 2.2 level AA. Keep the axe tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice` (`AXE_TAGS` in `e2e/fixtures.ts`): a tag filter replaces axe's default rule set, and `wcag22aa` turns on `target-size`. A pass is not proof of 2.5.8.
- `bun run smoke` covers the app at `/` with a stubbed Maps API ([testing](testing.md), [golden path](golden-path.md)). Record manual evidence for what it does not exercise and list unrun automation: screen-reader output and live-region timing, 1.4.10 Reflow and 1.4.4 Resize Text (320 px, 200 %), 2.4.11 against overlays, 2.5.7 Dragging, 2.5.8 exceptions, 3.2.6 Consistent Help, 3.3.7 Redundant Entry, 3.3.8 Accessible Authentication. 2.4.13 is AAA and out of scope.
- Keyboard: `expectTabReachesEveryControl` (`e2e/keyboard.ts`) requires Tab to reach every control with a visible `:focus-visible` indicator, nothing covering it, no trap and Shift+Tab leaving the last control. The slice pins its own counts. When controls appear, the pin fails: set the new count and add ARIA snapshot and keyboard cases.
- Styling ([ADR-0021](../adr/0021-design-foundation-styling.md)): plain CSS and tokens in `apps/web/src/styles/`, loaded in the order fonts, tokens, base, components. The entry imports `shell.css` and the shell's `toast.css`. A slice imports its own `<name>.css` (tokens only) and the `components/*.css` it uses, so they load with its chunk. Colours, radii, shadows, motion and layers exist only in the `tokens*.css` files (lazy-only ones: `tokens-parts.css` or `tokens-map.css`); elsewhere use `var(--…)`. A new token needs both themes and a pair in `scripts/gates/design-contrast.ts`. Never use an inline style, `<style>` or inline script (CSP): dynamic values use `style.setProperty` or data attributes.
- Themes: System, Light, Dark at `msf:v1:theme` via `src/storage.ts` (`src/theme/theme.ts`; guard accesses). `public/theme-boot.js` is the one pre-paint script (classic, same origin, counted by `bundle:check`); add no other head script. Both also set `theme-color` (brand.md).
- Parts: `AppShell` (no header bar; header: brand (the one Home link), offline chip, "App controls"; one `main`; a route's `nav` makes a tab; `SectionNav` (`aria-current` links, never tabs) shows from two tabs, else no tab-bar room; 44 px handle; drag stops at peek; focus in a peeking sheet opens half; slices snap via `useSheet()`: typing full, a result half, "show on map" peek). Draw icons with `Icon` and one `icons/shapes/` module each. `useToast()` (`shell/toast.tsx`) shows one toast, Undo optional. Show a fare with `Price` (hides the taka sign, speaks "taka"). Fonts are Latin only; preload only what first paint uses. Put every new animation under the `base.css` reduced-motion rule.
- Map: `shell/map` is the one map layer (ADR-0030), after the panel in DOM: the schematic SVG, or our marks over the Google base map (ADR-0009). It is one `role="application"` tab stop with its own keys and three 44 px buttons.
- Error handling: `main.tsx` renders `StrictMode > ErrorBoundary > AppRoutes` with `rootErrorOptions`. `ErrorBoundary` is a small class. It catches render, lifecycle and constructor errors only, so event handlers, async callbacks and effects set their own error state. The fallback is a `main` with a `role="alert"` section named by its `h1`, a hint and a native "Try again" button. The section takes focus on mount (`tabIndex={-1}`, 3px outline from `base.css`). All fallback copy lives in `errorCopy`.
- Never render or log `error.message` or a stack: they can carry coordinates or URLs. `report-error.ts` logs only `<label>: <name>` (a built-in error name, else `Error` or `NonError`); the root callbacks use it. A failed request shows fixed copy keyed by error class (`copy.ts` in the feature), never the error ([security](security.md)). To debug, widen the reporter locally and never commit that.
- Read [testing](testing.md) for behavior, [security](security.md) for location and permissions, [API](api.md) for provider interaction.

## Enforced by

- `e2e/fixtures.ts` ([testing](testing.md)) fails a test on a console error, a page error or an axe violation. `scripts/policy/ui-docs.test.ts` fails if an axe scan bypasses `AXE_TAGS`. Fix the page, not the fixture.
- `e2e/error-fallback.e2e.ts`, `e2e/accessibility.e2e.ts`, `e2e/keyboard.ts`: fail on error-fallback, keyboard and ARIA snapshot regressions.
- `scripts/gates/design-contrast.test.ts` (handoff pairs, both themes), `scripts/gates/css-rules.test.ts` (no inline style, no colour literal outside `tokens.css`, load order), `e2e/design-foundation.e2e.ts` (themes, no flash, axe light and dark, preferences, sheet). Fix the token or rule, not the test.

## Read more

- [Moved UI detail](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-86-moved-ui.md): measurements, trade-offs, unverified items.
- [Design handoff reference](../design/handoff/README.md), [METRO-105](https://github.com/tashfiqul-islam/metro-station-finder/blob/docs-archive-2026-12/docs/evidence/metro-105.md).
