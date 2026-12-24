import { defineConfig, devices } from "@playwright/test";

import { SMOKE_READY, smokePort } from "./scripts/smoke/smoke-port.ts";

// With no SMOKE_PORT, `vite preview` binds a free port itself, and the webServer `wait` below stores it in SMOKE_PORT
// before the workers start, so their copy of this config sees the same port.
const fixedPort = (process.env["SMOKE_PORT"] ?? "") !== "";
const origin = `http://127.0.0.1:${smokePort(process.env)}`;
// The lab web-vitals spec measures load time, so no other test may share its CPU: it runs on its own, as the
// `vitals-lab` project (`SMOKE_VITALS_LAB=1`, set by scripts/smoke/smoke-port.ts).
// The brand-asset spec checks served files, which are the same in every browser.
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
// One worker, so its own tests never overlap either.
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
  // One worker per CI shard: with two, a hosted runner is overloaded and pages go seconds without a frame. CI gets its
  // parallelism from more shards instead (.github/workflows/quality.yml).
  ...(onCi ? { workers: 1 } : {}),
  forbidOnly: true,
  // The lab run keeps its own output folders: Playwright empties them, and a failed main run must keep its traces.
  reporter: [
    [onCi ? "github" : "list"],
    [
      "html",
      { open: "never", outputFolder: labRun ? "playwright-report/lab" : "playwright-report" },
    ],
  ],
  outputDir: labRun ? "test-results/lab" : "test-results",
  // Prints the port the preview server bound.
  globalSetup: "./scripts/smoke/print-smoke-port.ts",
  // Service workers are blocked unless a spec opts in with `test.use({ serviceWorkers: "allow" })`: a worker would add
  // requests to journeys that check exact request lists.
  use: {
    baseURL: origin,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  projects: labRun ? [vitalsLab] : onCi ? projects : projects.slice(0, 1),
  webServer: {
    // The built app and the Worker, served by `vite preview`. The web app is rebuilt first with the fake key below,
    // because the key is compiled in. A variable set here wins over any `.env` file, so a smoke run never carries a
    // real key.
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
