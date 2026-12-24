import { defineConfig } from "vitest/config";

import { sharedTestOptions } from "./vitest.shared.ts";

// Vitest runs beside `bun test`, which keeps `scripts/`; bunfig.toml `[test] pathIgnorePatterns` hides these projects
// from it. To add a project, list it here, spread `sharedTestOptions` in it and add its sources to `coverage.include`.
export default defineConfig({
  test: {
    ...sharedTestOptions,
    projects: [
      "apps/api",
      "apps/web",
      // The packages are inline because .dependency-cruiser.mts keeps test-runner imports out of packages/*.
      // scripts/gates/configuration.ts checks that each project spreads `sharedTestOptions`.
      {
        test: {
          ...sharedTestOptions,
          name: "core",
          root: "packages/core",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
      {
        test: {
          ...sharedTestOptions,
          name: "contracts",
          root: "packages/contracts",
          environment: "node",
          include: ["src/**/*.test.ts"],
        },
      },
    ],
    coverage: {
      // Istanbul, because workerd (the API) has no V8 coverage and one run takes one provider.
      provider: "istanbul",
      reporter: ["text", "lcov"],
      reportsDirectory: "coverage/vitest",
      // Every product source file: one that no test loads counts as 0 percent and fails the thresholds.
      include: [
        "apps/api/src/**/*.{ts,tsx}",
        "apps/web/src/**/*.{ts,tsx}",
        "packages/*/src/**/*.{ts,tsx}",
      ],
      exclude: ["{apps,packages}/*/src/**/*.test.{ts,tsx}"],
      thresholds: { perFile: true, statements: 100, branches: 100, functions: 100, lines: 100 },
    },
  },
});
