import { isRecord } from "../lib/guards";
import printSmokePort from "./print-smoke-port";

test("planning#278 the global setup prints the bound port once and stops a run that has none", () => {
  const saved = process.env["SMOKE_PORT"];
  const err = jest.spyOn(process.stderr, "write").mockImplementation(() => true);
  try {
    delete process.env["SMOKE_PORT"];
    expect(() => printSmokePort()).toThrow("the preview server did not report its port");
    process.env["SMOKE_PORT"] = "";
    expect(() => printSmokePort()).toThrow("the preview server did not report its port");
    expect(err).not.toHaveBeenCalled();
    process.env["SMOKE_PORT"] = "4174";
    printSmokePort();
    expect(err.mock.calls).toEqual([["smoke port 4174\n"]]);
  } finally {
    err.mockRestore();
    if (saved === undefined) delete process.env["SMOKE_PORT"];
    else process.env["SMOKE_PORT"] = saved;
  }
});

test("planning#278 the Playwright config runs that global setup", async () => {
  // A template specifier, as in smoke-port.test.ts: tsc then leaves Playwright's DOM types out of this project.
  const tag = "setup";
  const loaded: unknown = await import(`../../playwright.config.ts?${tag}`);
  const config = isRecord(loaded) ? loaded["default"] : undefined;
  expect(isRecord(config) ? config["globalSetup"] : undefined).toBe(
    "./scripts/smoke/print-smoke-port.ts",
  );
});
