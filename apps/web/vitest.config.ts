import { fileURLToPath } from "node:url";

import { defineProject } from "vitest/config";

import { sharedTestOptions } from "../../vitest.shared.ts";

// The web component tests run in happy-dom inside Vitest's own worker (ADR-0016 stage 2). Each test file gets
// a fresh DOM, so no file registers or unregisters globals. Coverage and thresholds are root-only options
// and live in the root vitest.config.ts.
//
// planning#220: `vmThreads` sets the environment up once per worker and gives each file a fresh VM context,
// window and module graph. Environment setup fell from about 38 to 5 percent of the run. `isolate: false` was
// rejected: it shares one module graph and DOM across files, and 90 of 779 tests failed on per-file mocks and
// lazy chunks that another file had already loaded. Values made by Node or happy-dom outside the VM have another realm's prototypes, so
// `toStrictEqual` against a literal fails on them (Vitest pool docs); compare those with `toEqual`.
export default defineProject({
  test: {
    ...sharedTestOptions,
    name: "web",
    environment: "happy-dom",
    pool: "vmThreads",
    // Unit tests must never see a real Maps key from the shell or a `.env` file: blank means "no key".
    env: { VITE_GOOGLE_MAPS_API_KEY: "" },
    // Absolute: scripts/policy/test-order.test.ts merges this config with a fixture root, where a relative path breaks.
    setupFiles: [fileURLToPath(new URL("./vitest.setup.ts", import.meta.url))],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
