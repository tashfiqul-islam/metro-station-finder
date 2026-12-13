import { defineConfig } from "vitest/config";

import { sharedTestOptions } from "./vitest.shared.ts";

// ADR-0016: Vitest runs beside `bun test` (which keeps `scripts/`). The files a project lists run only under
// Vitest and are ignored by bunfig.toml `[test] pathIgnorePatterns`. Add a project here, give it a config that spreads
// `sharedTestOptions`, and add its sources to `coverage.include`.
export default defineConfig({
  test: {
    ...sharedTestOptions,
    projects: [
      "apps/api",
      "apps/web",
      // The pure packages run in Vitest's node environment (METRO-176). They are inline projects, not a
      // vitest.config.ts each: the layer rules in .dependency-cruiser.mts keep test-runner imports out of packages/*.
      // Each spreads `sharedTestOptions` itself; scripts/gates/configuration.ts checks every one of them.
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
      // Workerd cannot use V8 coverage and Vitest cannot mix providers in one run, so the whole Vitest run
      // (API in workerd, web in happy-dom, core and contracts in node) uses istanbul and writes one lcov file, separate from Bun's.
      provider: "istanbul",
      reporter: ["text", "lcov"],
      reportsDirectory: "coverage/vitest",
      include: ["apps/api/src/**/*.ts", "apps/web/src/**/*.{ts,tsx}", "packages/*/src/**/*.ts"],
      exclude: ["{apps,packages}/*/src/**/*.test.{ts,tsx}"],
      thresholds: { perFile: true, statements: 100, lines: 100, functions: 100, branches: 100 },
    },
  },
});
