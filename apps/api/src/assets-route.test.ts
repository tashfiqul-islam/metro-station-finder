import { parseErrorEnvelope } from "@metro/contracts";
import { expect, test } from "vitest";

import { expectSecurityHeaders } from "../test-support/security-headers";
import { createApp } from "./app";

function envWith(respond: (request: Request) => Response): Env {
  // The generated Env types ASSETS as the full workerd Fetcher; only `fetch` is used here.
  return {
    ASSETS: {
      fetch: (input, init) =>
        Promise.resolve(respond(input instanceof Request ? input : new Request(input, init))),
      connect: () => {
        throw new Error("connect is not used by the assets route");
      },
    },
    VITALS_RATE_LIMITER: {
      limit: () => {
        throw new Error("the rate limiter is not used by the assets route");
      },
    },
  };
}

function html(contentType = "text/html; charset=utf-8"): Response {
  return new Response("<!doctype html>", { headers: { "content-type": contentType } });
}

const IMMUTABLE = "public, max-age=31536000, immutable";

/** Like the real ASSETS fetcher, whose response headers are immutable (set() throws). */
function script(): Response {
  const response = new Response("console.log(1)", {
    headers: { "content-type": "text/javascript", "cache-control": IMMUTABLE },
  });
  Object.defineProperty(response.headers, "set", {
    value: () => {
      throw new TypeError("immutable headers");
    },
  });
  return response;
}

test("/assets/* passes a real asset through and keeps its immutable Cache-Control", async () => {
  const response = await createApp().request("/assets/index-abc.js", {}, envWith(script));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/javascript");
  expect(response.headers.get("cache-control")).toBe(IMMUTABLE);
  expect(await response.text()).toBe("console.log(1)");
  expectSecurityHeaders(response);
});

test.each(["/assets/missing-abc.js", "/sw.js"])(
  "%s answers an HTML fallback page with an uncached 404 envelope",
  async (path) => {
    const response = await createApp().request(
      path,
      {},
      envWith(() => html()),
    );
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expectSecurityHeaders(response);
    expect(parseErrorEnvelope(await response.json()).error.code).toBe("not_found");
  },
);

test("/assets/* turns a bare 404 (no 404.html to serve) into the uncached 404 envelope", async () => {
  const response = await createApp().request(
    "/assets/missing-abc.js",
    {},
    envWith(() => new Response(null, { status: 404 })),
  );
  expect(response.status).toBe(404);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expectSecurityHeaders(response);
  expect(parseErrorEnvelope(await response.json()).error.code).toBe("not_found");
});

test("the HTML check ignores the case of the content type", async () => {
  const response = await createApp().request(
    "/assets/missing.js",
    {},
    envWith(() => html("TEXT/HTML")),
  );
  expect(response.status).toBe(404);
});

test("a response without a content type passes through", async () => {
  const response = await createApp().request(
    "/assets/blob",
    {},
    envWith(() => new Response("x")),
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("x");
});

test("a 304 without a content type passes through", async () => {
  const response = await createApp().request(
    "/assets/index-abc.js",
    { headers: { "if-none-match": '"abc"' } },
    envWith(() => new Response(null, { status: 304 })),
  );
  expect(response.status).toBe(304);
});

test("HEAD passes through to the asset fetcher", async () => {
  let method = "";
  const response = await createApp().request(
    "/assets/index-abc.js",
    { method: "HEAD" },
    envWith((request) => {
      method = request.method;
      return script();
    }),
  );
  expect(response.status).toBe(200);
  expect(method).toBe("HEAD");
  expect(await response.text()).toBe("");
});

test.each(["/assets/index-abc.js", "/sw.js"])(
  "other methods on %s return a 405 envelope with Allow and never reach the fetcher",
  async (path) => {
    let called = false;
    const env = envWith(() => {
      called = true;
      return script();
    });
    const response = await createApp().request(path, { method: "POST" }, env);
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET, HEAD");
    expectSecurityHeaders(response);
    expect(parseErrorEnvelope(await response.json()).error.code).toBe("method_not_allowed");
    expect(called).toBe(false);
  },
);

test("/sw.js passes a real worker through with its own revalidating Cache-Control, not immutable", async () => {
  const cacheControl = "public, max-age=0, must-revalidate";
  const worker = () =>
    new Response("self.addEventListener('fetch', () => {})", {
      headers: { "content-type": "text/javascript", "cache-control": cacheControl },
    });
  const response = await createApp().request("/sw.js", {}, envWith(worker));
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("text/javascript");
  expect(response.headers.get("cache-control")).toBe(cacheControl);
  expectSecurityHeaders(response);
});

/** The ASSETS fetcher as the deep-page route sees it: `/404` is the 404 page (200), any other path a page of its own. */
function pages(seen: string[]): Env {
  return envWith((request) => {
    const { pathname } = new URL(request.url);
    seen.push(`${request.method} ${pathname}`);
    const page = pathname === "/404" ? "<h1>404 page</h1>" : `<h1>page ${pathname}</h1>`;
    const response = new Response(page, {
      headers: {
        "content-type": "text/html",
        "content-security-policy": "default-src 'self'",
        "cache-control": "public, max-age=0, must-revalidate",
      },
    });
    // Like the real ASSETS fetcher, whose response headers are immutable.
    for (const method of ["set", "append", "delete"] as const)
      Object.defineProperty(response.headers, method, {
        value: () => {
          throw new TypeError("immutable headers");
        },
      });
    return response;
  });
}

test.each([
  "/fare/uttara-north/motijheel/extra",
  "/fare/a/b/c/d",
  "/fare/a//b",
  "/station/farmgate/extra",
  "/station/nowhere/a/b",
  "/station//farmgate",
])("%s, deeper than any page, is the 404 page with a 404, never a route's page", async (path) => {
  const seen: string[] = [];
  const response = await createApp().request(path, {}, pages(seen));
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("<h1>404 page</h1>");
  expect(response.headers.get("content-type")).toBe("text/html");
  expect(response.headers.get("content-security-policy")).toBe("default-src 'self'");
  expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
  expectSecurityHeaders(response);
  expect(seen).toEqual(["GET /404"]);
});

test.each([
  "/station/",
  "/station",
  "/station/farmgate",
  "/station/farmgate/",
  "/station/nowhere",
  "/fare/uttara-north/motijheel",
  "/fare/uttara-north/motijheel/",
  "/fare/nowhere/motijheel",
])("%s, a page's own shape, is answered by the assets", async (path) => {
  const seen: string[] = [];
  const response = await createApp().request(path, {}, pages(seen));
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(`<h1>page ${path}</h1>`);
  expect(response.headers.get("cache-control")).toBe("public, max-age=0, must-revalidate");
  expectSecurityHeaders(response);
  expect(seen).toEqual([`GET ${path}`]);
});

test("a POST to a deep page path is the 404 page too, fetched with GET", async () => {
  const seen: string[] = [];
  const response = await createApp().request("/fare/a/b/c", { method: "POST" }, pages(seen));
  expect(response.status).toBe(404);
  expect(await response.text()).toBe("<h1>404 page</h1>");
  expectSecurityHeaders(response);
  expect(seen).toEqual(["GET /404"]);
});

test("a page's own shape keeps its method on the way to the assets", async () => {
  const seen: string[] = [];
  const response = await createApp().request("/station/farmgate", { method: "HEAD" }, pages(seen));
  expect(seen).toEqual(["HEAD /station/farmgate"]);
  expect(response.status).toBe(200);
});

test.each([
  ["/station/Farmgate", "/station/farmgate"],
  ["/station/bijoy-sarani", "/station/bijoy-sharani"],
  ["/station/Bijoy%20Sarani", "/station/bijoy-sharani"],
  ["/fare/farmgate/farmgate", "/fare?from=farmgate&to=farmgate"],
  // The query string is kept.
  ["/station/Farmgate?utm_source=x", "/station/farmgate?utm_source=x"],
  ["/fare/farmgate/farmgate?utm_source=x", "/fare?utm_source=x&from=farmgate&to=farmgate"],
])(
  "%s is a permanent redirect to %s, with the security headers, and fetches no asset",
  async (path, target) => {
    const seen: string[] = [];
    const response = await createApp().request(path, {}, pages(seen));
    expect(response.status).toBe(301);
    expect(response.headers.get("location")).toBe(target);
    expectSecurityHeaders(response);
    expect(seen).toEqual([]);
  },
);
