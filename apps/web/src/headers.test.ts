import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

type HeaderRules = Record<string, Record<string, string>>;

/** Minimal `_headers` reader: unindented line = URL pattern, indented `Name: value` = header. */
function parseHeadersFile(text: string): HeaderRules {
  const result: HeaderRules = {};
  let current: Record<string, string> | undefined;
  for (const raw of text.split(/\r?\n/u)) {
    if (raw.trim() === "" || raw.trimStart().startsWith("#")) continue;
    if (!/^\s/u.test(raw)) {
      current = {};
      result[raw.trim()] = current;
      continue;
    }
    if (current === undefined) throw new Error(`header before any URL: ${raw}`);
    const colon = raw.indexOf(":");
    const name = raw.slice(0, colon).trim().toLowerCase();
    if (name in current) throw new Error(`duplicate header ${name}`);
    current[name] = raw.slice(colon + 1).trim();
  }
  return result;
}

function rules(): HeaderRules {
  return parseHeadersFile(readFileSync(join(import.meta.dirname, "../public/_headers"), "utf8"));
}

test("METRO-31 parseHeadersFile reads url blocks with indented headers", () => {
  expect(parseHeadersFile("# c\n/a/*\n  X-A: 1\n  X-B: two: three\n\n/b\n  X-C: 3\n")).toEqual({
    "/a/*": { "x-a": "1", "x-b": "two: three" },
    "/b": { "x-c": "3" },
  });
});

test("METRO-31 parseHeadersFile rejects a header before any url and a duplicate header", () => {
  expect(() => parseHeadersFile("  X-A: 1\n")).toThrow("before any URL");
  expect(() => parseHeadersFile("/a\n  X-A: 1\n  x-a: 2\n")).toThrow("duplicate");
});

/** Directive name to its source list, from a CSP header value. */
function directives(policy: string): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const part of policy.split(";")) {
    const [name, ...sources] = part.trim().split(/\s+/u);
    if (name === undefined || name === "") continue;
    if (name in result) throw new Error(`duplicate directive ${name}`);
    result[name] = sources;
  }
  return result;
}

test("planning#196 directives throws on a duplicated directive name", () => {
  expect(() =>
    directives(
      "script-src 'self' 'unsafe-inline'; script-src 'self' https://maps.googleapis.com https://maps.gstatic.com",
    ),
  ).toThrow("duplicate directive script-src");
});

test("METRO-88 directives reads a CSP header into directive and sources", () => {
  expect(directives("default-src 'self'; img-src 'self' data:; object-src 'none'")).toEqual({
    "default-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "object-src": ["'none'"],
  });
  expect(directives("")).toEqual({});
});

test("METRO-31 every page gets the security headers", () => {
  const all = rules()["/*"];
  expect(all).toBeDefined();
  expect(all?.["x-content-type-options"]).toBe("nosniff");
  expect(all?.["permissions-policy"]).toBe("geolocation=(self)");
  // Not no-referrer: the Maps browser key is referrer-restricted.
  expect(all?.["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(all?.["x-frame-options"]).toBe("DENY");
  // One year, subdomains, and never `preload` (ADR-0011 amendment, METRO-174).
  expect(all?.["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
  expect(all?.["cross-origin-opener-policy"]).toBe("same-origin");
});

test("METRO-88 the CSP is enforced, not Report-Only", () => {
  const all = rules()["/*"];
  expect(all?.["content-security-policy"]).toBeDefined();
  expect(all?.["content-security-policy-report-only"]).toBeUndefined();
});

/**
 * Every source in a policy that the rules refuse, as `directive source`. Keywords: `'self'` everywhere, `'none'` outside
 * script-src and style-src, and `'unsafe-inline'` on style-src only (planning#196, ADR-0011 amendment 2026-11-17). Hashes,
 * nonces, `'strict-dynamic'`, `'unsafe-eval'`, `'unsafe-hashes'` and every other keyword are refused, so a hash or nonce
 * next to `'unsafe-inline'` fails (a browser would ignore `'unsafe-inline'` then). Hosts: no wildcard, `blob:`, `http:`, `https:`; script-src also no `data:`, `ws:`, `wss:`.
 */
function refusedSources(csp: Record<string, string[]>): string[] {
  const refused: string[] = [];
  for (const [name, sources] of Object.entries(csp)) {
    const allowedKeywords =
      name === "script-src"
        ? ["'self'"]
        : name === "style-src"
          ? ["'self'", "'unsafe-inline'"]
          : ["'self'", "'none'"];
    for (const source of sources) {
      const bad = source.startsWith("'")
        ? !allowedKeywords.includes(source)
        : source.includes("*") ||
          [
            "blob:",
            "http:",
            "https:",
            ...(name === "script-src" ? ["data:", "ws:", "wss:"] : []),
          ].includes(source);
      if (bad) refused.push(`${name} ${source}`);
    }
  }
  return refused;
}

const refuse = (policy: string): string[] => refusedSources(directives(policy));

test("planning#196 refusedSources refuses every banned source and accepts the shipped shape", () => {
  const hash = "'sha256-6THUUcZnIM+50QUKRA2tjLYNFvBVYjT3//X9aTSTJWc='";
  expect(
    refuse(
      "script-src 'self' https://maps.googleapis.com; style-src 'self' https://fonts.googleapis.com 'unsafe-inline'; object-src 'none'",
    ),
  ).toEqual([]);
  expect(refuse("script-src 'self' 'unsafe-inline'")).toEqual(["script-src 'unsafe-inline'"]);
  expect(refuse(`style-src 'self' 'unsafe-inline' ${hash}`)).toEqual([`style-src ${hash}`]);
  expect(refuse("style-src 'self' 'unsafe-inline' 'nonce-abc123'")).toEqual([
    "style-src 'nonce-abc123'",
  ]);
  expect(refuse("style-src 'unsafe-inline' 'strict-dynamic'")).toEqual([
    "style-src 'strict-dynamic'",
  ]);
  expect(refuse("script-src 'self' 'unsafe-eval' 'unsafe-hashes' 'wasm-unsafe-eval'")).toEqual([
    "script-src 'unsafe-eval'",
    "script-src 'unsafe-hashes'",
    "script-src 'wasm-unsafe-eval'",
  ]);
  expect(refuse("style-src 'unsafe-hashes'")).toEqual(["style-src 'unsafe-hashes'"]);
  expect(refuse("img-src 'self' 'unsafe-inline' blob: http: https: * *.example.test")).toEqual([
    "img-src 'unsafe-inline'",
    "img-src blob:",
    "img-src http:",
    "img-src https:",
    "img-src *",
    "img-src *.example.test",
  ]);
  expect(refuse("script-src 'none'")).toEqual(["script-src 'none'"]);
  expect(refuse("script-src 'self' data: ws: wss:")).toEqual([
    "script-src data:",
    "script-src ws:",
    "script-src wss:",
  ]);
  // data: stays allowed where the policy needs it: images.
  expect(refuse("img-src 'self' data:")).toEqual([]);
});

test("METRO-88 the CSP allows exactly the justified Google hosts and nothing broader", () => {
  const csp = directives(rules()["/*"]?.["content-security-policy"] ?? "");
  expect(csp).toEqual({
    "default-src": ["'self'"],
    "script-src": ["'self'", "https://maps.googleapis.com", "https://maps.gstatic.com"],
    // `'unsafe-inline'` and no hash or nonce: the browser ignores it while one is present (planning#196, ADR-0011).
    "style-src": ["'self'", "https://fonts.googleapis.com", "'unsafe-inline'"],
    "font-src": ["'self'", "https://fonts.gstatic.com"],
    "img-src": ["'self'", "data:", "https://maps.gstatic.com", "https://maps.googleapis.com"],
    "connect-src": [
      "'self'",
      "https://maps.googleapis.com",
      "https://places.googleapis.com",
      "https://routes.googleapis.com",
    ],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  });
  expect(refusedSources(csp)).toEqual([]);
});

test("METRO-31, planning#348 m11 only hashed /assets/* is immutable; the share image is cached; pages never set Cache-Control", () => {
  const all = rules();
  expect(all["/assets/*"]?.["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect(all["/og/*"]?.["cache-control"]).toBe("public, max-age=2592000");
  expect(all["/*"]?.["cache-control"]).toBeUndefined();
  expect(Object.keys(all)).toEqual(["/*", "/assets/*", "/og/*"]);
});
