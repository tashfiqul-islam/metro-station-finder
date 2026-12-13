import { expect, test } from "vitest";

import { createApp } from "./app";
import app from "./index";

const EXPECTED = {
  "x-content-type-options": "nosniff",
  "permissions-policy": "geolocation=(self)",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "cross-origin-opener-policy": "same-origin",
} as const;

function expectSecurityHeaders(response: Response): void {
  for (const [name, value] of Object.entries(EXPECTED)) {
    expect(response.headers.get(name)).toBe(value);
  }
  // CSP is a static-asset (HTML) concern; the JSON API has none (ADR-0011).
  expect(response.headers.get("content-security-policy")).toBeNull();
  // Never preload: it is hard to undo (ADR-0011 amendment, METRO-174).
  expect(response.headers.get("strict-transport-security")).not.toContain("preload");
}

test("METRO-31 404, 405 and 500 API responses carry the security headers", async () => {
  expectSecurityHeaders(await app.request("/api/unknown"));
  expectSecurityHeaders(await app.request("/assets/x.js", { method: "POST" }));
  // The 500 comes from a probe route registered through the seam (the one real route cannot fail).
  const failing = createApp(
    () => {},
    (probe) => {
      probe.get("/api/probe", () => {
        throw new Error("boom");
      });
    },
  );
  const response = await failing.request("/api/probe");
  expect(response.status).toBe(500);
  expectSecurityHeaders(response);
});
