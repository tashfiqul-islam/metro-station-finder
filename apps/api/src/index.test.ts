import { parseErrorEnvelope } from "@metro/contracts";
import { exports } from "cloudflare:workers";
import { expect, test } from "vitest";

import app from "./index";

test("every /api/* request returns a 404 with a schema-valid error envelope (only POST /api/vitals exists)", async () => {
  for (const path of ["/api/unknown", "/api", "/api/nearest"]) {
    const response = await app.request(path);
    expect(response.status).toBe(404);
    expect(parseErrorEnvelope(await response.json()).error.code).toBe("not_found");
  }
});

test("the real Worker entry runs inside workerd and answers /api/* with the 404 envelope", async () => {
  // Proves the runtime: Bun and Node report other user agents.
  expect(navigator.userAgent).toBe("Cloudflare-Workers");
  const response = await exports.default.fetch("https://metro.test/api/unknown");
  expect(response.status).toBe(404);
  expect(parseErrorEnvelope(await response.json()).error.code).toBe("not_found");
});

test("a missing /assets/* file is a 404 error envelope through the real Worker entry", async () => {
  const response = await exports.default.fetch("https://metro.test/assets/missing.js");
  expect(response.status).toBe(404);
  expect(parseErrorEnvelope(await response.json()).error.code).toBe("not_found");
});

test("a missing /sw.js is a 404 error envelope through the real Worker entry, never index.html", async () => {
  const response = await exports.default.fetch("https://metro.test/sw.js");
  expect(response.status).toBe(404);
  expect(response.headers.get("content-type")).not.toContain("text/html");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(parseErrorEnvelope(await response.json()).error.code).toBe("not_found");
});
