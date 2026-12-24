# ADR-0021: Plain CSS and design tokens

- Status: Accepted
- Date: 2026-11-08

## Context

The owner's approved design is plain CSS: tokens, global component classes, two variable fonts and Lucide icons. The CSP forbids inline styles of our own, and first-visit bytes are limited.

## Decision

- Plain CSS and custom-property tokens in `apps/web/src/styles/`, with no styling dependency. Colours, radii, shadows, motion, layers and layout sizes live only in `tokens*.css`. A component's CSS is imported by the module that draws it.
- No inline style, script or `style` attribute. Dynamic values use `style.setProperty` or data attributes ([ADR-0011](0011-security-headers.md)).
- Themes are System, Light and Dark. `public/theme-boot.js`, the one script in the head, sets the theme and the `theme-color` tags before the first paint.
- Fonts are Hanken Grotesk and JetBrains Mono, self-hosted Latin subsets with `font-display: swap`. Icons are one module each in `icons/shapes/`, drawn as inline SVG.
- Below 768 px the controls float over the map, with a bottom sheet and a tab bar. From 768 px a sidebar holds the brand, the navigation and the screen. The DOM order is header, nav, main. Navigation uses links with `aria-current="page"`, never tabs.
- With reduced motion, nothing transitions.

## Consequences

- One set of tokens drives both themes and forced colours.
- Tailwind, CSS-in-JS and CSS Modules stay out: each is a dependency or a rewrite of the design's classes.

Enforced by: `scripts/gates/design-contrast.test.ts`, `e2e/fixtures.ts` (a CSP violation fails the test) and `e2e/design-foundation.e2e.ts`.
