import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

import { portOf } from "./smoke-port.ts";

/**
 * A gzip front for the preview server. `vite preview` sends JS and CSS uncompressed, but the Cloudflare edge compresses
 * them, so the throttled LCP check loads the app through this front to measure the bytes a rider downloads. Gzip, not
 * Brotli: the edge may send either, and gzip is the larger, so the check errs on the slow side.
 *
 * It forwards only a GET or HEAD for a listed path to its one upstream; anything else gets a fixed 400, 404 or 405 and
 * is never fetched. The fetched URL is built from the fixed origin and the listed path, never from the request's text.
 */
export interface GzipProxy {
  readonly origin: string;
  close(): Promise<void>;
}

const COMPRESSIBLE = /^(?:text\/|application\/(?:javascript|json|manifest\+json)|image\/svg\+xml)/u;
/** Headers the front sets itself, or that describe the upstream connection. */
const DROPPED = new Set([
  "content-length",
  "content-encoding",
  "transfer-encoding",
  "connection",
  "keep-alive",
  "location",
]);
const METHODS = new Set(["GET", "HEAD"]);

/**
 * The upstream URL for a request target, or null when the target is not a path on the upstream origin: it must start
 * with one `/` (not `//`, not `/\`), and must resolve to `upstream`'s own origin.
 */
export function upstreamTarget(target: string | undefined, upstream: string): URL | null {
  const origin = new URL(upstream).origin;
  if (target === undefined || !target.startsWith("/") || /^\/[/\\]/u.test(target)) return null;
  const url = new URL(target, origin);
  return url.origin === origin ? url : null;
}

/** A redirect's `Location` as a path on the upstream origin, or null when it leaves that origin. */
export function sameOriginLocation(location: string, upstream: string): string | null {
  const origin = new URL(upstream).origin;
  const url = new URL(location, origin);
  return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : null;
}

/** Forwards one request to the upstream and answers with its response, gzip-encoded when that applies. */
async function relay(
  upstream: string,
  paths: ReadonlyMap<string, string>,
  request: IncomingMessage,
  response: ServerResponse,
) {
  const method = request.method ?? "";
  if (!METHODS.has(method)) {
    response.writeHead(405, { allow: "GET, HEAD" }).end("method not allowed");
    return;
  }
  const url = upstreamTarget(request.url, upstream);
  if (url === null) {
    response.writeHead(400).end("bad request target");
    return;
  }
  const path = paths.get(url.pathname);
  if (path === undefined) {
    response.writeHead(404).end("not found");
    return;
  }
  const headers = new Headers();
  for (const name of ["accept"]) {
    const value = request.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  const answer = await fetch(`${new URL(upstream).origin}${path}`, {
    method,
    headers,
    redirect: "manual",
  });
  const raw = Buffer.from(await answer.arrayBuffer());
  const out: Record<string, string> = {};
  for (const [name, value] of answer.headers) if (!DROPPED.has(name)) out[name] = value;
  const location = answer.headers.get("location");
  const kept = location === null ? null : sameOriginLocation(location, upstream);
  if (kept !== null) out["location"] = kept;
  const gzip =
    (request.headers["accept-encoding"] ?? "").includes("gzip") &&
    raw.length > 0 &&
    COMPRESSIBLE.test(answer.headers.get("content-type") ?? "");
  const sent = gzip ? gzipSync(raw) : raw;
  if (gzip) out["content-encoding"] = "gzip";
  out["content-length"] = String(sent.length);
  response.writeHead(answer.status, out);
  response.end(sent);
}

/** `paths`: the absolute paths the front may forward, such as `/` and `/assets/index-abc.js`. */
export async function startGzipProxy(
  upstream: string,
  paths: readonly string[],
): Promise<GzipProxy> {
  const allowed = new Map(paths.map((path) => [path, path]));
  const server = createServer((request, response) => {
    relay(upstream, allowed, request, response).catch(() => {
      // Fixed text, never the error: the check fails on the missing page, not on this message.
      response.writeHead(502).end("upstream unavailable");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${String(portOf(server.address()))}`,
    close: async () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((error) => (error === undefined ? resolve() : reject(error)));
      }),
  };
}
