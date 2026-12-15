// Note (METRO-102): scripts/ is not a layer here. The one script-to-app import, scripts/smoke/smoke-live.ts reading
// apps/web/src/features/nearest-station/copy.ts (no imports of its own), is pinned by an allowlist test in
// scripts/policy/script-imports.test.ts so the hint text lives once. No rule below was changed for it.
export default {
  forbidden: [
    { name: "no-cycles", severity: "error", from: {}, to: { circular: true } },
    {
      name: "no-unresolved",
      comment:
        "cloudflare:workers and cloudflare:test are runtime modules that only workerd provides (types come from the Worker test project).",
      severity: "error",
      from: {},
      to: { couldNotResolve: true, pathNot: "^cloudflare:(workers|test)$" },
    },
    {
      name: "core-imports-only-core",
      comment:
        "Core is dependency-free: it may import only other core source modules (packages/core/src), no package, no runtime builtin (node:*, bun:*) and no file outside src. Its tests may add the test runner, which lint bans from production code (METRO-176).",
      severity: "error",
      from: { path: "^packages/core/" },
      to: { pathNot: "^packages/core/src/|(^|/)node_modules/vitest/" },
    },
    {
      name: "contracts-imports-only-core-and-schema-library",
      comment: "Contracts may import core and the Standard Schema library (valibot) only; its tests may add the test runner, which lint bans from production code (METRO-176).",
      severity: "error",
      from: { path: "^packages/contracts/" },
      to: {
        pathNot: "^packages/(contracts|core)/|(^|/)node_modules/(valibot|vitest)/",
        dependencyTypesNot: ["core"],
      },
    },
    {
      name: "web-imports-core-public-entry-only",
      comment: "The browser app may run core, but only through its public entry.",
      severity: "error",
      from: { path: "^apps/web/" },
      to: { path: "^packages/core/", pathNot: "^packages/core/src/index\\.ts$" },
    },
    {
      name: "maps-library-only-in-maps-adapter",
      comment:
        "Google Maps libraries (@vis.gl/react-google-maps and @googlemaps/*) are imported only by apps/web/src/adapters/maps, the one place that touches Google; everything else gets a fake in tests.",
      severity: "error",
      from: { pathNot: "^apps/web/src/adapters/maps/" },
      to: { path: "(^|/)node_modules/(@vis\\.gl/react-google-maps|@googlemaps)/" },
    },
    {
      name: "contracts-public-entry-only",
      comment:
        "Outside the package, contracts is reached only through its public entry (src/index.ts, the package exports map).",
      severity: "error",
      from: { pathNot: "^packages/contracts/" },
      to: { path: "^packages/contracts/", pathNot: "^packages/contracts/src/index\\.ts$" },
    },
    {
      name: "web-imports-contracts-as-types-only",
      comment:
        "The browser bundle may import contracts as types only (import type), so the schema library stays out of it; the Worker validates (ADR-0019). Test files are exempt: they check payloads against the runtime schema.",
      severity: "error",
      from: { path: "^apps/web/src/", pathNot: "\\.test\\.tsx?$" },
      to: { path: "^packages/contracts/", dependencyTypesNot: ["type-only"] },
    },
    {
      name: "shell-never-imports-features",
      comment:
        "The shell (apps/web/src/shell) never imports a screen module under apps/web/src/features, in any form: a shell chunk that carries a screen breaks the bundle buckets (ADR-0029, planning#195). Shared pure helpers live outside features (apps/web/src/stations). Test files are exempt: a shell test may render a screen.",
      severity: "error",
      from: { path: "^apps/web/src/shell/", pathNot: "\\.test\\.tsx?$" },
      to: { path: "^apps/web/src/features/" },
    },
    {
      name: "apps-never-import-each-other",
      comment: "Web and API communicate over HTTP and the shared contract, never by import.",
      severity: "error",
      from: { path: "^apps/([^/]+)/" },
      to: { path: "^apps/", pathNot: "^apps/$1/" },
    },
  ],
  options: {
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "node", "default", "types"],
    },
    // Without this the cruiser drops imports TypeScript erases (`import type`), so type-only edges
    // would bypass every rule. It also makes `type-only` a dependency type rules can match.
    tsPreCompilationDeps: true,
    doNotFollow: { path: "node_modules" },
    // node_modules stays in the graph (not followed) so layering rules can see third-party imports. Only the
    // workspace's own build output is excluded: a pattern matching any `dist/` also dropped every package whose
    // entry lives in its dist folder, so core importing `vite` or a feature importing a Maps library passed.
    exclude: { path: "^(apps|packages)/[^/]+/dist/" },
  },
};
