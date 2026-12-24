import { Hono } from "hono";
import { secureHeaders } from "hono/secure-headers";

import { envelope } from "./envelope";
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
 * Page paths the Worker answers first (wrangler.jsonc `run_worker_first`). A path deeper than a real page would
 * otherwise get the nearest `404.html`, which under `station/` and `fare/` is that route's own page.
 */
const DEEP_PAGES = ["/station/*", "/fare/*"] as const;
/** `/station/`, a station's page or a fare pair's page, with or without a trailing slash: the assets answer these. */
const PAGE_SHAPE = /^\/(?:station\/?|station\/[^/]+\/?|fare\/[^/]+\/[^/]+\/?)$/u;
/** Where the assets serve the 404 page, with a 200. */
const NOT_FOUND_PAGE = "/404";

const REQUEST_ID = /^[A-Za-z0-9_-]{8,64}$/u;
const GIT_SHA = /^[0-9a-f]{40}$/u;

/**
 * Same values as apps/web/public/_headers; every other secureHeaders default stays on. HSTS is set because Hono's
 * default is 180 days and ours is one year, never `preload`, which is hard to undo. No CSP: these responses are JSON.
 */
const SECURE_HEADERS = {
  strictTransportSecurity: "max-age=31536000; includeSubDomains",
  referrerPolicy: "strict-origin-when-cross-origin",
  xFrameOptions: "DENY",
  permissionsPolicy: { geolocation: ["self"] },
} as const satisfies Parameters<typeof secureHeaders>[0];

/**
 * A raw path can hold a secret, so only a path in this exact-match list is logged as itself; every other request
 * logs `/api/*`.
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
 * Builds the API. Tests inject the log sink, and use `register` to add probe routes that fail; it runs before the
 * 404 catch-all.
 */
export function createApp(log: Logger = consoleLogger, register: (app: ApiApp) => void = () => {}) {
  const app: ApiApp = new Hono();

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

  // Only the page's own script may post. The origin is checked before the limiter, so a refused post never spends the
  // shared quota. A non-browser client can forge `Origin`: this stops cross-site pages, not scripted floods. The
  // limiter's key is the route, never an IP or a position, so every client at one Cloudflare location shares the count.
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
  // Cloudflare answers a missing file with an HTML page, which _headers would mark immutable under /assets/ and a
  // browser checking /sw.js would take for a worker. So any HTML answer here is a miss.
  for (const path of WORKER_FIRST_ASSETS) {
    app.get(path, async (context) => {
      const asset = await context.env.ASSETS.fetch(context.req.raw);
      // With no 404.html to serve, the fetcher answers a bare 404.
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
      // Another spelling of a station's page, or the same station twice, moves to the canonical URL.
      const target = canonicalPage(context.req.path, new URL(context.req.url).search);
      if (target !== null) return context.redirect(target, 301);
      // Copied for the same reason as the asset above: its headers are immutable.
      if (PAGE_SHAPE.test(context.req.path)) {
        const asset = await context.env.ASSETS.fetch(context.req.raw);
        return new Response(asset.body, asset);
      }
      const page = await context.env.ASSETS.fetch(new URL(NOT_FOUND_PAGE, context.req.url));
      return new Response(page.body, { status: 404, headers: page.headers });
    });
  }
  app.all("/api/*", (context) => context.json(envelope("not_found", "No such API route"), 404));
  // Only the error's class name is logged: its message can carry coordinates or URLs.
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
