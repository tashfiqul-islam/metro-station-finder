# UI and accessibility

Read when: building or changing components in `apps/web/src`, interaction, focus, error copy or accessibility checks.

## Rules

- Read [parity](../product/feature-parity.md) and the [glossary](../product/glossary.md) for existing journeys and terms; do not invent behavior. Each UI slice specifies its states, keyboard and focus behavior, labels, screen-reader feedback and responsive checks. Keep geographic station selection and walking-route distance distinct.
- The target is WCAG 2.2 AA. Keep the axe tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice` (`AXE_TAGS` in `e2e/fixtures.ts`); a tag filter replaces axe's defaults, and `wcag22aa` turns on `target-size`.
- Smoke does not prove screen-reader output, live-region timing, 1.4.10 Reflow, 1.4.4 Resize Text, 2.4.11 against overlays, 2.5.7 Dragging, 2.5.8 exceptions, 3.2.6, 3.3.7 or 3.3.8. Record manual evidence for these, or list them as not run.
- Keyboard: `expectTabReachesEveryControl` (`e2e/keyboard.ts`) needs Tab to reach every control with a visible, uncovered `:focus-visible` indicator and no trap. When controls change, update the pinned count and add ARIA snapshot and keyboard cases.
- Styling ([ADR-0021](../adr/0021-design-foundation-styling.md)): plain CSS and tokens in `src/styles/`. A slice imports its own `<name>.css` and the `components/*.css` it uses. Colours, radii, shadows, motion and layers exist only in `tokens*.css`; elsewhere use `var(--…)`. A new token needs both themes and a contrast pair in `scripts/gates/design-contrast.ts`. No inline style, `<style>` or inline script (CSP): set dynamic values with `style.setProperty` or data attributes. Put every animation under the `base.css` reduced-motion rule.
- Themes are System, Light and Dark, stored through `src/storage.ts`. `public/theme-boot.js` is the one pre-paint script; add no other head script.
- Prerender ([ADR-0037](../adr/0037-prerender-home-screen-and-hydrate.md)): routes, stations and fare pairs render to HTML at build time and hydrate. The first render must match: read storage, `navigator` or the viewport only after hydration (`useHydrated()`, an effect, or a server snapshot). A mismatch fails smoke. Prerendered form controls carry `autocomplete="off"`.
- Shell parts: `AppShell` has one `main`; `SectionNav` uses `aria-current` links, never tabs; touch targets are at least 44 px. Draw icons with `Icon`; show toasts with `useToast()`; show a fare with `Price`, which speaks "taka". The map (`shell/map`, [ADR-0030](../adr/0030-persistent-map-layer-and-app-maps-provider.md)) is one `role="application"` tab stop after the panel.
- Errors: `ErrorBoundary` catches render errors only, so handlers, async code and effects keep their own error state. The fallback is a focused `role="alert"` section named by its `h1` with a native "Try again" button; its copy lives in `errorCopy`.
- Never render or log `error.message`: `report-error.ts` logs only `<label>: <name>`, and a failed request shows fixed copy from the feature's `copy.ts` keyed by error class. To debug, widen the reporter locally and never commit it.

## Enforced by

- `e2e/fixtures.ts` fails a test on a console or page error (a CSP violation included) or an axe violation; `scripts/gates/e2e-fixtures.test.ts` fails a spec that does not take `test` from it. Fix the page, not the fixture.
- `e2e/{error-fallback,accessibility,design-foundation}.e2e.ts` and `scripts/gates/design-contrast.test.ts`. Fix the token or rule, not the test.

## Read more

- [Brand](../product/brand.md), [golden path](golden-path.md), [testing](testing.md), [security](security.md).
