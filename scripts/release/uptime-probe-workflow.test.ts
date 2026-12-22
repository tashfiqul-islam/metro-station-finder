import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/** planning#340: the inline uptime probe checks the live headers that apps/web/public/_headers sets (ADR-0011). */
const workflow = readFileSync(resolve(".github/workflows/uptime-probe.yml"), "utf8");
const headers = readFileSync(resolve("apps/web/public/_headers"), "utf8");

test("the probe's header values are the ones _headers sets, and the job holds no permission", () => {
  for (const [header, value] of [
    ["X-Content-Type-Options", "nosniff"],
    ["Strict-Transport-Security", "max-age=31536000; includeSubDomains"],
  ] as const) {
    expect(headers).toContain(`  ${header}: ${value}\n`);
    expect(workflow).toContain(`'^${header.toLowerCase()}: *${value}$'`);
  }
  expect(headers).toMatch(/^ {2}Content-Security-Policy: default-src 'self';/mu);
  expect(workflow).toContain("'^content-security-policy: *[^[:space:]]'");
  expect(workflow).toContain("    permissions: {}\n");
  expect(workflow).not.toContain("actions/checkout@");
});
