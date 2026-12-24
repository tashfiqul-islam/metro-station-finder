import { expect, test } from "vitest";

import { expectSecurityHeaders } from "../test-support/security-headers";
import { createApp } from "./app";

test("404, 405 and 500 API responses carry the security headers and no CSP", async () => {
  const app = createApp(
    () => {},
    (probe) => {
      probe.get("/api/probe", () => {
        throw new Error("boom");
      });
    },
  );
  for (const [response, status] of [
    [await app.request("/api/unknown"), 404],
    [await app.request("/assets/x.js", { method: "POST" }), 405],
    [await app.request("/api/probe"), 500],
  ] as const) {
    expect(response.status).toBe(status);
    expectSecurityHeaders(response);
    // CSP is for HTML pages; these are JSON.
    expect(response.headers.get("content-security-policy")).toBeNull();
  }
});
