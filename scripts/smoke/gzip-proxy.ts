import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

import { portOf } from "./smoke-port.ts";

/**
 * A gzip-encoding front for the preview server (planning#244, ADR-0036). `vite preview` sends JS and CSS
 * uncompressed; the Cloudflare edge compresses them for a browser that accepts it. The throttled LCP check measures
 * the bytes a rider downloads, so it loads the app through this front: every response passes through unchanged except
 * that a text body is gzip-encoded when the browser accepts gzip. Gzip, not Brotli: the edge may send either, and gzip
 * is the larger, so the check errs on the slow side.
 *
 * It forwards only to its one upstream origin: a GET or HEAD whose request target is a path. Anything else (another
 * method, an absolute or protocol-relative target, a target that resolves to another origin) gets a fixed 400 or
 * 405 and is never fetched. A redirect is passed on only when its `Location` stays on the upstream origin.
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
async function relay(upstream: string, request: IncomingMessage, response: ServerResponse) {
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
  const headers = new Headers();
  for (const name of ["accept"]) {
    const value = request.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  // Only the validated path and query cross over, after the fixed origin and a constant slash, so no request target
  // can choose the host (CodeQL js/request-forgery).
  const answer = await fetch(`${new URL(upstream).origin}/${url.pathname.slice(1)}${url.search}`, {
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

export async function startGzipProxy(upstream: string): Promise<GzipProxy> {
  const server = createServer((request, response) => {
    relay(upstream, request, response).catch(() => {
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
