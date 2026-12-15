/** Playwright globalSetup (planning#278): one line with the smoke origin's port; the webServer has bound it by now. */
export default function printSmokePort(): void {
  const port = process.env["SMOKE_PORT"];
  // Without it the workers' baseURL would fall back to 4173, not the bound port: stop the run instead.
  if (port === undefined || port === "")
    throw new Error("the preview server did not report its port");
  process.stderr.write(`smoke port ${port}\n`);
}
