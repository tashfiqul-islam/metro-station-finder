import { createServer, request as httpRequest, type Server } from "node:http";
import { gunzipSync } from "node:zlib";

import {
  sameOriginLocation,
  startGzipProxy,
  upstreamTarget,
  type GzipProxy,
} from "./gzip-proxy.ts";
import { portOf } from "./smoke-port.ts";

interface Answer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: Buffer;
}

/** A local server that records every request target it receives and answers with `respond`. */
async function serve(
  respond: (
    target: string,
    answer: (status: number, headers: Record<string, string>, body: string) => void,
  ) => void,
): Promise<{ server: Server; origin: string; hits: string[] }> {
  const hits: string[] = [];
  const server = createServer((request, response) => {
    hits.push(request.url ?? "");
    respond(request.url ?? "", (status, headers, body) => {
      response.writeHead(status, headers).end(body);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return { server, origin: `http://127.0.0.1:${String(portOf(server.address()))}`, hits };
}

/** Sends a raw request target (absolute, protocol-relative, anything) to the proxy, as a client may. */
async function send(
  proxy: GzipProxy,
  method: string,
  target: string,
  headers: Record<string, string> = {},
) {
  const { port } = new URL(proxy.origin);
  return new Promise<Answer>((resolve, reject) => {
    const outgoing = httpRequest(
      { host: "127.0.0.1", port, method, path: target, headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    outgoing.on("error", reject);
    outgoing.end();
  });
}

const close = async (server: Server) =>
  new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

test("the proxy forwards a path to its upstream, gzip-encoded, and refuses every other target or method without fetching it", async () => {
  const other = await serve((_target, answer) =>
    answer(200, { "content-type": "text/plain" }, "other"),
  );
  const upstream = await serve((target, answer) => {
    if (target === "/away") answer(302, { location: `${other.origin}/stolen` }, "");
    else if (target === "/home") answer(302, { location: "/index.html?x=1" }, "");
    else answer(200, { "content-type": "text/javascript" }, "upstream body");
  });
  const proxy = await startGzipProxy(upstream.origin, ["/assets/app.js", "/away", "/home"]);
  try {
    const ok = await send(proxy, "GET", "/assets/app.js", { "accept-encoding": "gzip" });
    expect(ok.status).toBe(200);
    expect(ok.headers["content-encoding"]).toBe("gzip");
    expect(gunzipSync(ok.body).toString()).toBe("upstream body");
    expect((await send(proxy, "HEAD", "/assets/app.js")).status).toBe(200);
    const otherHost = new URL(other.origin).host;
    for (const target of [
      `${other.origin}/x`,
      `//${otherHost}/x`,
      `/\\${otherHost}/x`,
      `http://user@${otherHost}/x`,
    ]) {
      const refused = await send(proxy, "GET", target);
      expect(refused.status, target).toBe(400);
      expect(refused.body.toString(), target).toBe("bad request target");
    }
    // A path that is not a built file is not fetched either.
    const unlisted = await send(proxy, "GET", "/secret");
    expect(unlisted.status).toBe(404);
    expect(unlisted.body.toString()).toBe("not found");
    for (const method of ["POST", "PUT", "DELETE"]) {
      const refused = await send(proxy, method, "/api/vitals");
      expect(refused.status, method).toBe(405);
    }
    // A redirect that leaves the upstream keeps its status but loses its Location; one that stays keeps a path.
    const away = await send(proxy, "GET", "/away");
    expect(away.status).toBe(302);
    expect(away.headers["location"]).toBeUndefined();
    expect((await send(proxy, "GET", "/home")).headers["location"]).toBe("/index.html?x=1");
    expect(other.hits).toEqual([]);
    expect(upstream.hits).toEqual(["/assets/app.js", "/assets/app.js", "/away", "/home"]);
    await close(upstream.server);
    const down = await send(proxy, "GET", "/home");
    expect([down.status, down.body.toString()]).toEqual([502, "upstream unavailable"]);
  } finally {
    await proxy.close();
    await close(upstream.server);
    await close(other.server);
  }
}, 10_000);

test("a request target resolves only to a path on the upstream origin", () => {
  const upstream = "http://127.0.0.1:4173";
  expect(upstreamTarget("/a/b?c=1", upstream)?.href).toBe("http://127.0.0.1:4173/a/b?c=1");
  for (const target of [
    undefined,
    "",
    "x",
    "http://evil.test/",
    "//evil.test/",
    "/\\evil.test/",
    "http://127.0.0.1:4173@evil.test/",
  ])
    expect(upstreamTarget(target, upstream), String(target)).toBeNull();
});

test("a Location is kept only as a path on the upstream origin", () => {
  const upstream = "http://127.0.0.1:4173";
  expect(sameOriginLocation("/next?a=1#b", upstream)).toBe("/next?a=1#b");
  expect(sameOriginLocation("http://127.0.0.1:4173/next", upstream)).toBe("/next");
  for (const location of [
    "http://evil.test/",
    "//evil.test/x",
    "/\\evil.test/x",
    "https://127.0.0.1:4173/",
  ])
    expect(sameOriginLocation(location, upstream), location).toBeNull();
});
