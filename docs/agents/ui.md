# UI and accessibility

Read when: building or changing components in `apps/web/src`, interaction, focus, error copy or accessibility checks.

## Rules

- Use the [glossary](../product/glossary.md)'s terms and do not invent behavior. Every UI change settles its states, keyboard and focus behavior, labels, screen-reader feedback and small-screen layout. Keep straight-line distance and walking distance apart.
- The target is WCAG 2.2 AA. Keep the axe tags in `AXE_TAGS` (`e2e/fixtures.ts`); a tag filter replaces axe's defaults, and `wcag22aa` turns on `target-size`.
- The browser tests do not prove screen-reader output, live-region timing, 1.4.10 Reflow, 1.4.4 Resize Text, 2.4.11 against overlays, 2.5.7 Dragging, 2.5.8 exceptions, 3.2.6, 3.3.7 or 3.3.8. Record a manual check for these, or list them as not run.
- Keyboard: `expectTabReachesEveryControl` (`e2e/keyboard.ts`) needs Tab to reach every control with a visible, uncovered focus ring and no trap. When controls change, update its count and add ARIA snapshot and keyboard cases.
- Styling ([ADR-0021](../adr/0021-design-foundation-styling.md)): plain CSS and tokens in `src/styles/`. A slice imports its own CSS and the `components/*.css` it uses. Colours, radii, shadows, motion and layers exist only in `tokens*.css`; elsewhere use `var(--…)`. A new token needs both themes and a contrast pair in `scripts/gates/design-contrast.ts`.
- No inline style, `<style>` or inline script (CSP): set dynamic values with `style.setProperty` or data attributes. Every animation obeys the reduced-motion rule in `base.css`. `public/theme-boot.js` is the one script in the head.
- Prerender ([ADR-0037](../adr/0037-prerender-home-screen-and-hydrate.md)): the first render must match the built HTML. Read storage, `navigator` or the viewport only after hydration (`useHydrated()`, an effect or a server snapshot). Prerendered form controls carry `autocomplete="off"`.
- Shell: one `main`, in `AppShell`. `SectionNav` uses `aria-current` links, never tabs. Touch targets are at least 44 px. Draw icons with `Icon`, show toasts with `useToast()`, and show a fare with `Price`, which speaks "taka". The map is one `role="application"` tab stop after the panel. Google's logo and terms are never covered.
- Errors: `ErrorBoundary` catches render errors only, so handlers, async code and effects keep their own error state. Its fallback is a focused `role="alert"` section, named by its `h1`, with a "Try again" button.
- Never render or log `error.message`. `report-error.ts` logs only `<label>: <name>`, and a failed request shows fixed copy from the feature's `copy.ts`. To debug, widen the reporter locally and never commit it.

## Enforced by

- `e2e/fixtures.ts`: a console or page error (a CSP violation included) or an axe violation. `scripts/gates/e2e-fixtures.test.ts`: a spec that does not take `test` from it. Fix the page, not the fixture.
- `scripts/gates/design-contrast.test.ts` and `e2e/{error-fallback,accessibility,design-foundation}.e2e.ts`. Fix the token or rule, not the test.

## Read more

- [Brand](../product/brand.md), [golden path](golden-path.md), [testing](testing.md).
