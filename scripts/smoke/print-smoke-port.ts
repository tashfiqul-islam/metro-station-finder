/** Playwright globalSetup: prints the smoke origin's port, which the webServer has bound by now. */
export default function printSmokePort(): void {
  const port = process.env["SMOKE_PORT"];
  // Without it the workers would fall back to 4173, which may not be the bound port.
  if (port === undefined || port === "")
    throw new Error("the preview server did not report its port");
  process.stderr.write(`smoke port ${port}\n`);
}
