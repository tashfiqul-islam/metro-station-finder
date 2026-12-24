import { parseErrorEnvelope } from "@metro/contracts";
import { expect, test } from "vitest";

import { createApp, type ApiApp } from "./app";

// These tests pin the { error: { code, message } } envelope: a new error shape, such as RFC 9457 problem+json, is a
// contract change.

// The 500 comes from a probe route: the one real route cannot fail.
const probe = (app: ApiApp) => {
  app.get("/api/probe", () => {
    throw new Error("secret internal detail");
  });
};
const makeApp = () => createApp(undefined, probe);

test("error responses are application/json envelopes, not problem+json", async () => {
  const cases = [
    [await makeApp().request("/api/unknown"), 404, "not_found"],
    [await makeApp().request("/assets/x.js", { method: "POST" }), 405, "method_not_allowed"],
    [await makeApp().request("/api/probe"), 500, "internal_error"],
  ] as const;
  for (const [response, status, code] of cases) {
    expect(response.status).toBe(status);
    expect(response.headers.get("content-type")).toBe("application/json");
    const body: unknown = await response.json();
    expect(parseErrorEnvelope(body).error.code).toBe(code);
    // No `status` member: the HTTP status line is the only carrier of the status.
    expect(Object.keys(parseErrorEnvelope(body))).toEqual(["error"]);
  }
});

test("the API 404, 405 and 500 set no Cache-Control", async () => {
  const app = makeApp();
  for (const response of [
    await app.request("/api/unknown"),
    await app.request("/assets/x.js", { method: "POST" }),
    await app.request("/api/probe"),
  ]) {
    expect(response.headers.get("cache-control")).toBeNull();
  }
});

test("a 500 never leaks the thrown error's text in the body", async () => {
  const response = await makeApp().request("/api/probe");
  expect(response.status).toBe(500);
  const text = await response.text();
  expect(text).not.toContain("secret internal detail");
  expect(parseErrorEnvelope(JSON.parse(text)).error.code).toBe("internal_error");
});
