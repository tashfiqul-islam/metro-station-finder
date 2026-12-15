/** Whether the person asked for reduced motion (`prefers-reduced-motion: reduce`); the toast and the theme button read it. */
export const reducedMotion = (): boolean =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;
