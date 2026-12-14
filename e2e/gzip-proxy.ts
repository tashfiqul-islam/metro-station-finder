import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { gzipSync } from "node:zlib";

import { portOf } from "../scripts/smoke/smoke-port";

/**
 * A gzip-encoding front for the preview server (planning#244, ADR-0036). `vite preview` sends JS and CSS
 * uncompressed; the Cloudflare edge compresses them for a browser that accepts it. The throttled LCP check measures
 * the bytes a rider downloads, so it loads the app through this front: every response passes through unchanged except
 * that a text body is gzip-encoded when the browser accepts gzip. Gzip, not Brotli: the edge may send either, and gzip
 * is the larger, so the check errs on the slow side.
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
]);

/** Forwards one request to the upstream and answers with its response, gzip-encoded when that applies. */
async function relay(upstream: string, request: IncomingMessage, response: ServerResponse) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) if (Buffer.isBuffer(chunk)) chunks.push(chunk);
  const headers = new Headers();
  for (const name of ["accept", "content-type"]) {
    const value = request.headers[name];
    if (typeof value === "string") headers.set(name, value);
  }
  const answer = await fetch(new URL(request.url ?? "/", upstream), {
    method: request.method ?? "GET",
    headers,
    body: chunks.length === 0 ? null : Buffer.concat(chunks),
    redirect: "manual",
  });
  const raw = Buffer.from(await answer.arrayBuffer());
  const out: Record<string, string> = {};
  for (const [name, value] of answer.headers) if (!DROPPED.has(name)) out[name] = value;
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
