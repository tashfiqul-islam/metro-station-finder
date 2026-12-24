// Test options every Vitest config must spread (scripts/gates/configuration.ts enforces it): a project does not always
// inherit the root `test` options. Random order exposes tests that share state. Vitest prints each run's seed; reproduce
// with `--sequence.seed=N`. Never set `seed` here: a fixed seed is a fixed order.
export const sharedTestOptions = {
  sequence: { shuffle: true },
} as const;
