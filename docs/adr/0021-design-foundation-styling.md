# ADR-0021: Style with plain CSS and design tokens, load the landing slice lazily

- Status: Accepted
- Date: 2026-11-08

## Context

The owner-approved design handoff (Lagoon palette, glass panels, light and dark) is plain static files: tokens, base and component CSS in global BEM classes, two variable fonts, Lucide icons and a theme boot script. Every slice builds on it. We ship no inline style or script of our own, and first-visit bytes are limited.

## Decision

- Plain CSS and custom-property tokens in `apps/web/src/styles/`, no styling dependency. Order: fonts, tokens, base, components; `styles/index.css` comes first in the entry stylesheet. Component CSS is split per component and imported by the module that draws it. `fonts-mono.css` and `tokens-parts.css` are imported from TypeScript, not CSS `@import`, so each lands in one chunk. Colours, radii, shadows, motion, layers and layout sizes live only in `tokens*.css`.
- No inline style, script or `style` attribute of our own; dynamic values use CSSOM `setProperty` or data attributes. `style-src 'unsafe-inline'` exists only for Google's injected styles ([ADR-0011](0011-security-headers.md)).
- Themes System, Light and Dark, saved at `localStorage["msf:v1:theme"]` through `src/storage.ts` (the old `msf-theme` key is migrated). `public/theme-boot.js`, one external head script under 600 bytes, sets the theme and both `theme-color` tags before paint. The prerendered page ([ADR-0037](0037-prerender-home-screen-and-hydrate.md)) carries all three theme icons; CSS shows the one matching `data-theme`.
- Fonts: Hanken Grotesk (preloaded) and JetBrains Mono (on use), Latin variable woff2, `font-display: swap`. Icons: per-icon modules in `icons/shapes/`, drawn as inline SVG.
- Shell (handoff revision 10): no header bar. Below 768 px the brand chip and controls float over the map, with a bottom sheet and tab bar; from 768 px the brand (44 px) tops the sidebar and navigation is a four-column bar. DOM order is header, nav, main; links use `aria-current="page"`, never tabs.
- Sheet: handle row 44 px, `--sheet-peek` 262 px; keyboard focus entering the panel at peek opens it to half; snaps are announced as "Panel <height>".
- Reduced motion: `base.css` sets `transition: none !important` everywhere.
- Screens, the landing one included, load lazily; limits are [ADR-0029](0029-bundle-budget-model-v2.md)'s and [ADR-0035](0035-bundle-limits-from-a-performance-target.md)'s.

## Consequences

- One token set drives every theme and contrast mode; a slice adds a CSS import, not tooling.
- Tailwind, CSS-in-JS and CSS Modules stay rejected: a dependency or a rewrite of the handoff's classes.

Enforced by: `scripts/gates/design-contrast.test.ts`, the `e2e/fixtures.ts` console guard (a CSP violation from an inline style fails), `e2e/design-foundation.e2e.ts`, `bun run bundle:check`.
