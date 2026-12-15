// Test options every Vitest config must spread (scripts/gates/configuration.ts enforces it). A project given as a
// config file or directory (apps/api, apps/web) does not inherit the root `test` options, so ordering lives here:
// with `shuffle` only in the root config, tests inside a project's files kept their source order (measured in
// workerd, METRO-77). Since Vitest 5 an inline project (core, contracts) does inherit them, but is still spread
// on purpose: the gate checks every project the same way, so none can lose the shuffle unnoticed.
//
// Random order exposes shared-state coupling. Vitest picks a new seed per run and prints it
// (`Running tests with seed "N"`); reproduce with `--sequence.seed=N`. Never set `seed` here:
// a fixed seed is a fixed order.
export const sharedTestOptions = {
  sequence: { shuffle: true },
} as const;
