import type { ErrorEnvelope } from "@metro/contracts";
import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";

import { canonicalPage } from "./page-redirect";
import { vitalsRoutes, type LoggedVital } from "./vitals";

/**
 * One structured log line. Only these fields exist, so nothing else (query string, headers, bodies,
 * error messages) can be logged by accident. See docs/agents/observability.md.
 */
export type LogLine =
  | {
      level: "info";
      event: "request";
      requestId: string;
      method: string;
      path: string;
      status: number;
      durationMs: number;
      /** Present only on an accepted `POST /api/vitals`. */
      vital?: LoggedVital;
    }
  | { level: "error"; event: "error"; requestId: string; errorName: string };

export type Logger = (line: LogLine) => void;

export type ApiApp = Hono<{
  Bindings: Env;
  Variables: { requestId: string; vital?: LoggedVital };
}>;

/** Workers Observability collects console output; one JSON object per line is the contract. */
const consoleLogger: Logger = (line) => {
  // oxlint-disable-next-line eslint/no-console -- the Workers log sink is the console
  console.log(JSON.stringify(line));
};

/** Static files the Worker answers first (wrangler.jsonc `run_worker_first`) so a miss is a 404, not index.html. */
const WORKER_FIRST_ASSETS = ["/assets/*", "/sw.js"] as const;

/**
 * planning#335: page paths the Worker answers first (wrangler.jsonc `run_worker_first` has `/station/*`, less each
 * station's own page, `/fare/*\/*\/*` and each same-station pair), because the nearest `404.html` under `station/` and
 * `fare/` is that route's page (ADR-0040). Another spelling of a page is redirected (planning#348); a path of a page's
 * own shape (`PAGE_SHAPE`) goes on to the assets as before; a deeper one gets the 404 page.
 */
const DEEP_PAGES = ["/station/*", "/fare/*"] as const;
/**
 * A station's page or a fare pair's page, with or without a trailing slash; and `/station/`, the route's own page,
 * which `/station/*` sends here since planning#348 and the assets answer as before.
 */
const PAGE_SHAPE = /^\/(?:station\/?|station\/[^/]+\/?|fare\/[^/]+\/[^/]+\/?)$/u;
/** Where the assets serve the 404 page with a 200 (Cloudflare serves `404.html` at its own path, ADR-0040). */
const NOT_FOUND_PAGE = "/404";

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/u;
const GIT_SHA = /^[0-9a-f]{40}$/u;

function envelope(code: string, message: string): ErrorEnvelope {
  return { error: { code, message } };
}

/**
 * Same values as apps/web/public/_headers. Every other secureHeaders default stays on, including
 * Cross-Origin-Opener-Policy: same-origin. HSTS is set explicitly because Hono's default is 180 days
 * and the policy is one year; never `preload` (ADR-0011 amendment, METRO-174). No CSP: these
 * responses are JSON and never rendered.
 */
const SECURE_HEADERS = {
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
  referrerPolicy: "strict-origin-when-cross-origin",
  xFrameOptions: "DENY",
  permissionsPolicy: { geolocation: ["self"] },
} as const satisfies Parameters<typeof secureHeaders>[0];

/**
 * The route pattern to log. A raw path is never logged: only a path in this exact-match list is
 * logged as itself, and every other request (unknown routes, any path with a secret in it) logs
 * `/api/*`. Add a route's exact pattern here when it lands.
 */
const FALLBACK_LOGGED_PATH = "/api/*";
const LOGGED_ROUTES: ReadonlySet<string> = new Set(["/api/vitals"]);

function loggedPath(path: string): string {
  return LOGGED_ROUTES.has(path) ? path : FALLBACK_LOGGED_PATH;
}

function previewSha(env: unknown): string | undefined {
  if (typeof env !== "object" || env === null || !("PREVIEW_SHA" in env)) return undefined;
  const value = env.PREVIEW_SHA;
  return typeof value === "string" && GIT_SHA.test(value) ? value : undefined;
}

/**
 * Builds the API. The log sink and the route registration are injectable so failure paths can be
 * tested. Real routes (`POST /api/vitals`) are registered here; `register` runs after them and before
 * the 404 catch-all, and tests use it for probe routes (docs/agents/api.md).
 */
export function createApp(log: Logger = consoleLogger, register: (app: ApiApp) => void = () => {}) {
  const app: ApiApp = new Hono();

  // Worker-generated responses: /api/* and the /assets/* 404 and 405 (ADR-0011).
  app.use("/api/*", secureHeaders(SECURE_HEADERS));
  for (const path of [...WORKER_FIRST_ASSETS, ...DEEP_PAGES])
    app.use(path, secureHeaders(SECURE_HEADERS));

  app.use("/api/*", async (context, next) => {
    const supplied = context.req.header("x-request-id");
    const requestId =
      supplied !== undefined && REQUEST_ID.test(supplied) ? supplied : crypto.randomUUID();
    context.set("requestId", requestId);
    const started = performance.now();
    await next();
    context.header("x-request-id", requestId);
    const sha = previewSha(context.env);
    if (sha !== undefined) context.header("x-preview-sha", sha);
    const vital = context.get("vital");
    log({
      level: "info",
      event: "request",
      requestId,
      method: context.req.method,
      path: loggedPath(context.req.path),
      status: context.res.status,
      durationMs: Math.round(performance.now() - started),
      ...(vital === undefined ? {} : { vital }),
    });
  });

  // planning#264: only the page's own script may post, so a cross-origin or Origin-less post is refused
  // before the limiter and never spends the shared quota. A browser cannot forge `Origin`; a non-browser
  // client can, so this stops cross-site pages, not scripted floods. The header is compared, never echoed.
  // planning#234: a ceiling before the body is read. The key is the route itself, never an IP or a
  // position, so the limiter holds no client identifier (ADR-0019, ADR-0009); the cost is that the
  // count is shared by every client at one Cloudflare location.
  app.post("/api/vitals", async (context, next) => {
    if (context.req.header("origin") !== new URL(context.req.url).origin) {
      return context.json(envelope("forbidden_origin", "Cross-origin request refused"), 403);
    }
    const { success } = await context.env.VITALS_RATE_LIMITER.limit({ key: "/api/vitals" });
    if (success) return next();
    return context.json(envelope("rate_limited", "Too many requests"), 429);
  });
  app.route("/", vitalsRoutes);
  register(app);
  // Worker-first for /assets/* (see wrangler.jsonc). Cloudflare answers a missing file with an HTML page (the
  // 404 page since planning#324, ADR-0040; the SPA's index.html as a 200 before), and _headers would mark that
  // immutable. Only a real asset may pass; an HTML answer under /assets/ is a miss. That includes any .html or
  // .htm file placed under /assets/ on purpose: it is indistinguishable from the fallback page and is a 404.
  // `/sw.js` follows the same rule (METRO-106, ADR-0024): were it missing, the fallback page would answer with
  // HTML, and a browser must see a miss, not HTML, when it checks for a new worker.
  for (const path of WORKER_FIRST_ASSETS) {
    app.get(path, async (context) => {
      const asset = await context.env.ASSETS.fetch(context.req.raw);
      // A 404 is a miss too: with "404-page" handling and no 404.html to serve, the fetcher answers a bare 404.
      const html = (asset.headers.get("content-type") ?? "").toLowerCase().startsWith("text/html");
      if (!html && asset.status !== 404) {
        // The fetcher's response has immutable headers; copy it so secureHeaders can add its own.
        return new Response(asset.body, asset);
      }
      context.header("Cache-Control", "no-store");
      return context.json(envelope("not_found", "No such asset"), 404);
    });
    app.all(path, (context) => {
      context.header("Allow", "GET, HEAD");
      return context.json(envelope("method_not_allowed", "Use GET"), 405);
    });
  }
  for (const path of DEEP_PAGES) {
    app.all(path, async (context) => {
      // planning#348 m5, m6: another spelling of a station's page, or the same station twice, is a permanent redirect
      // to the canonical URL, query kept. wrangler.jsonc sends only those paths here (`/station/*` with each station's
      // own page excepted, and `/fare/<id>/<id>`), so a canonical page never costs a Worker request.
      const target = canonicalPage(context.req.path, new URL(context.req.url).search);
      if (target !== null) return context.redirect(target, 301);
      // The fetcher's response has immutable headers; a copy lets secureHeaders add its own beside `_headers`.
      if (PAGE_SHAPE.test(context.req.path)) {
        const asset = await context.env.ASSETS.fetch(context.req.raw);
        return new Response(asset.body, asset);
      }
      const page = await context.env.ASSETS.fetch(new URL(NOT_FOUND_PAGE, context.req.url));
      return new Response(page.body, { status: 404, headers: page.headers });
    });
  }
  app.all("/api/*", (context) => context.json(envelope("not_found", "No such API route"), 404));
  // The cause is deliberately not echoed to clients or logged beyond its class name.
  app.onError((error, context) => {
    log({
      level: "error",
      event: "error",
      requestId: context.get("requestId"),
      errorName: error.name.slice(0, 64),
    });
    return context.json(envelope("internal_error", "Internal server error"), 500);
  });
  return app;
}
