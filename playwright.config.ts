import { defineConfig, devices } from "@playwright/test";

import { SMOKE_READY, smokePort } from "./scripts/smoke/smoke-port.ts";

// planning#278: with no SMOKE_PORT, `vite preview` binds a free port itself and the webServer `wait` below stores it in
// SMOKE_PORT before the workers start, so their copy of this config sees the bound port. An explicit SMOKE_PORT is
// used exactly.
const fixedPort = (process.env["SMOKE_PORT"] ?? "") !== "";
const origin = `http://127.0.0.1:${smokePort(process.env)}`;
// The lab web-vitals spec runs on Chromium only (METRO-44 part C): see docs/evidence/metro-44c.md. It measures LCP,
// so no other test may share its CPU (METRO-128): it is the `vitals-lab` project below, in its own invocation
// (`SMOKE_VITALS_LAB=1`, set by scripts/smoke/smoke-port.ts), and every other project ignores it.
// The brand-asset spec has run on Chromium only since METRO-107; other browsers serve the same files.
const vitalsLabSpec = "**/web-vitals-lab.e2e.ts";
const chromiumOnly = [vitalsLabSpec, "**/brand-assets.e2e.ts"];
const projects = [
  { name: "chromium", testIgnore: vitalsLabSpec, use: { ...devices["Desktop Chrome"] } },
  { name: "firefox", testIgnore: chromiumOnly, use: { ...devices["Desktop Firefox"] } },
  { name: "webkit", testIgnore: chromiumOnly, use: { ...devices["Desktop Safari"] } },
  { name: "mobile-chrome", testIgnore: chromiumOnly, use: { ...devices["Pixel 7"] } },
];
const labRun = process.env["SMOKE_VITALS_LAB"] === "1";
const onCi = ["true", "1"].includes(process.env["CI"] ?? "");
// One worker: its three tests never overlap either. Its results and report sit under the main run's folders, so a
// main run that failed keeps its traces when the lab run follows (Playwright empties its own output folders).
const vitalsLab = {
  name: "vitals-lab",
  testMatch: vitalsLabSpec,
  workers: 1,
  use: { ...devices["Desktop Chrome"] },
};

// Locally `bun run smoke` exercises Chromium; CI sets CI=true and runs every project.
export default defineConfig({
  testDir: "e2e",
  // `.e2e.ts` keeps `bun test` (which also matches `.spec.ts`) from loading Playwright specs.
  testMatch: "**/*.e2e.ts",
  // A flaky test is a defect: no retries anywhere.
  retries: 0,
  fullyParallel: true,
  // planning#183: one worker per CI shard, as Playwright's CI guide recommends. Two workers on a 4-vCPU hosted
  // runner (the default, half the cores) kept the run queue near 9.5 under WebKit, and pages went seconds without
  // a frame. CI gets its parallelism from more shards instead (.github/workflows/quality.yml).
  ...(onCi ? { workers: 1 } : {}),
  forbidOnly: true,
  // On GitHub Actions: failure annotations on the pull request, plus the HTML report the workflows upload.
  reporter: [
    [onCi ? "github" : "list"],
    [
      "html",
      { open: "never", outputFolder: labRun ? "playwright-report/lab" : "playwright-report" },
    ],
  ],
  outputDir: labRun ? "test-results/lab" : "test-results",
  // planning#278: prints the port the preview server bound, once per run (the webServer starts before it).
  globalSetup: "./scripts/smoke/print-smoke-port.ts",
  // Service workers are blocked unless a spec opts in with `test.use({ serviceWorkers: "allow" })` (METRO-106,
  // `e2e/offline-shell.e2e.ts` and the lab web-vitals spec): a registered worker after idle would add requests
  // to journeys that assert exact request lists, and would carry state between tests of one context.
  use: {
    baseURL: origin,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  projects: labRun ? [vitalsLab] : onCi ? projects : projects.slice(0, 1),
  webServer: {
    // The built app, served by `vite preview` with the Worker running in workerd. The web app is rebuilt
    // first with the fake key below (METRO-88): the key is compiled in, and `bun run build` has none. A
    // variable set here wins over any `.env` file, so a smoke run can never carry a real key, and the
    // Google hosts are stubbed in the tests, so it never reaches Google either.
    command:
      "node ../../node_modules/vite/bin/vite.js build && node ../../node_modules/vite/bin/vite.js preview",
    cwd: "apps/web",
    env: { VITE_GOOGLE_MAPS_API_KEY: "fake-key-for-tests" },
    ...(fixedPort ? { url: origin } : { wait: { stdout: SMOKE_READY } }),
    reuseExistingServer: false,
    timeout: 60_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
