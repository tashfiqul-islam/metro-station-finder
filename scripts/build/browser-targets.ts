/**
 * The browser support matrix (ADR-0031): the oldest browsers the built app supports, as Vite `build.target`
 * strings. They equal Vite 8's `'baseline-widely-available'` list, written out so a Vite major that moves its
 * default does not move ours silently. `browser-targets.test.ts` holds the ADR and this list together.
 */
export const BROWSER_TARGETS = ["chrome111", "edge111", "firefox114", "safari16.4", "ios16.4"];
