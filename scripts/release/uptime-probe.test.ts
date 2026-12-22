import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";
import {
  EXPECTED_VALUES,
  type FailureMode,
  MAX_BODY_BYTES,
  newRequestId,
  parseBaseUrl,
  probe,
  ProbeFailure,
  type ProbeFetch,
  type ProbeOptions,
  UNKNOWN_API_PATH,
  uptimeProbeMain,
} from "./uptime-probe.ts";

const ENVELOPE = JSON.stringify({ error: { code: "not_found", message: "No such API route" } });
const SECRET_MARKER = "secret-marker-do-not-print";
const LOOPBACK = { PROBE_ALLOW_LOOPBACK: "1" };
const encoder = new TextEncoder();

type Handler = (path: string, request: Request) => Response | Promise<Response>;

function page(extra: Record<string, string> = {}, status = 200): Response {
  return new Response("<!doctype html><title>x</title>", {
    status,
    headers: {
      ...EXPECTED_VALUES,
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": "default-src 'self'",
      ...extra,
    },
  });
}
/** The healthy API answer: echoes the request id the probe sent, as the Worker does. */
function missing(
  request: Request,
  extra: Record<string, string> = {},
  status = 404,
  body: string | ReadableStream<Uint8Array> = ENVELOPE,
): Response {
  return new Response(body, {
    status,
    headers: {
      ...EXPECTED_VALUES,
      "content-type": "application/json",
      "x-request-id": request.headers.get("x-request-id") ?? "none",
      ...extra,
    },
  });
}
type Route = (request: Request) => Response | Promise<Response>;
/** A healthy site; each test overrides one route. */
function site(overrides: { page?: Route; api?: Route } = {}): Handler {
  return (path, request) =>
    path === "/"
      ? (overrides.page ?? (() => page()))(request)
      : (overrides.api ?? missing)(request);
}

const servers: { stop(force?: boolean): unknown }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) void server.stop(true);
});

function serve(handler: Handler): string {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => handler(new URL(request.url).pathname, request),
  });
  servers.push(server);
  return `http://127.0.0.1:${server.port}`;
}

/** The ProbeFailure a probe ends with, or undefined when it passes or throws anything else. */
async function failureOf(
  origin: string,
  options: ProbeOptions = {},
): Promise<ProbeFailure | undefined> {
  try {
    await probe(origin, options);
  } catch (error) {
    return error instanceof ProbeFailure ? error : undefined;
  }
  return undefined;
}
const modeOf = async (origin: string, timeoutMs?: number): Promise<FailureMode | undefined> =>
  (await failureOf(origin, timeoutMs === undefined ? {} : { timeoutMs }))?.mode;

const without = (response: Response, name: string) => {
  response.headers.delete(name);
  return response;
};
const away: Route = () =>
  new Response(null, { status: 302, headers: { location: "http://127.0.0.2/" } });
const never: Route = () =>
  new Promise<Response>((resolve) => setTimeout(() => resolve(page()), 2000));
/** An API answer whose body is a new stream from `make`. */
const streamed =
  (make: () => ReadableStream<Uint8Array>): Route =>
  (request) =>
    missing(request, {}, 404, make());
/** Headers and the first byte arrive, then nothing. */
const stalledBody = streamed(
  () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode("{"));
      },
    }),
);
/** A body that never ends. */
const endlessBody = streamed(
  () =>
    new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(4096).fill(32));
      },
    }),
);
const dns: ProbeFetch = () => Promise.reject(new TypeError(`ENOTFOUND ${SECRET_MARKER}`));
const aborted: ProbeFetch = () => Promise.reject(new DOMException("x", "AbortError"));
const opaque: ProbeFetch = () =>
  Promise.resolve({ status: 0, headers: { get: () => null }, body: null });
/** A body stream that fails while being read with a plain error. */
const brokenBody: ProbeFetch = (input) =>
  Promise.resolve(
    input.endsWith("/")
      ? page()
      : {
          status: 404,
          headers: { get: () => null },
          body: new ReadableStream<Uint8Array>({
            pull(controller) {
              controller.error(new Error(SECRET_MARKER));
            },
          }),
        },
  );

test("METRO-44 a healthy local server passes through the real fetch, and a body at the cap is still read", async () => {
  const requested: string[] = [];
  const healthy = site();
  const origin = serve((path, request) => {
    requested.push(path);
    return healthy(path, request);
  });
  await probe(origin);
  expect(requested).toEqual(["/", UNKNOWN_API_PATH]);
  const padded = `${ENVELOPE}${" ".repeat(MAX_BODY_BYTES - ENVELOPE.length)}`;
  await probe(serve(site({ api: (request) => missing(request, {}, 404, padded) })));
});

test("METRO-44 the expected headers equal the files that set them", () => {
  const headersFile = readFileSync("apps/web/public/_headers", "utf8");
  // The vitest test that asserts the Worker's live responses states the same six values.
  const apiTest = readFileSync("apps/api/src/security-headers.test.ts", "utf8");
  expect(Object.keys(EXPECTED_VALUES)).toHaveLength(6);
  for (const [name, value] of Object.entries(EXPECTED_VALUES)) {
    expect(headersFile.split("\n").map((line) => line.trim().toLowerCase())).toContain(
      `${name}: ${value}`.toLowerCase(),
    );
    expect(apiTest).toContain(`"${name}": "${value}"`);
  }
});

test("METRO-44 fixture: every page and API failure mode fails with its own mode", async () => {
  const cases: [FailureMode, { page?: Route; api?: Route }][] = [
    ["page-status", { page: () => page({}, 500) }],
    ["page-status", { page: () => page({}, 204) }],
    ["page-content-type", { page: () => page({ "content-type": "application/json" }) }],
    ["page-headers", { page: () => page({ "content-security-policy": "" }) }],
    ["page-headers", { page: () => without(page(), "x-content-type-options") }],
    ["page-headers", { page: () => page({ "strict-transport-security": "max-age=0" }) }],
    ["redirect", { page: away }],
    ["api-status", { api: (request) => missing(request, {}, 200) }],
    ["api-envelope", { api: (request) => missing(request, {}, 404, "<html>not json</html>") }],
    ["api-request-id", { api: (request) => without(missing(request), "x-request-id") }],
    [
      "api-request-id-mismatch",
      { api: (request) => missing(request, { "x-request-id": "other-id-12345" }) },
    ],
    ["api-headers", { api: (request) => missing(request, { "x-frame-options": "ALLOW" }) }],
    ["api-body-too-large", { api: endlessBody }],
  ];
  for (const [mode, override] of cases) expect(await modeOf(serve(site(override)))).toBe(mode);
});

test("METRO-44 fixture: no answer, or headers then a stalled body, fails as a timeout", async () => {
  expect(await modeOf(serve(site({ api: never })), 50)).toBe("timeout");
  expect(await modeOf(serve(site({ api: stalledBody })), 300)).toBe("timeout");
  expect((await failureOf("https://example.invalid", { fetch: aborted }))?.mode).toBe("timeout");
});

test("METRO-44 fixture: network failures and opaque redirects fail without echoing the error", async () => {
  const origin = serve(site());
  for (const server of servers.splice(0)) await server.stop(true);
  expect(await modeOf(origin)).toBe("network");
  for (const fetch of [dns, brokenBody]) {
    const failure = await failureOf("https://example.invalid", { fetch });
    expect(failure?.mode).toBe("network");
    expect(String(failure)).not.toContain(SECRET_MARKER);
  }
  expect((await failureOf("https://example.invalid", { fetch: opaque }))?.mode).toBe("redirect");
});

test("METRO-44 the API request carries a searchable x-request-id the API must echo", async () => {
  const origin = serve(site());
  const ids: (string | null)[] = [];
  const recording: ProbeFetch = (input, init) => {
    ids.push(init.headers["x-request-id"] ?? null);
    return fetch(input, init);
  };
  await probe(origin, { fetch: recording });
  expect(ids[0]).toBeNull();
  expect(ids[1]).toMatch(/^[A-Za-z0-9_-]{8,64}$/u);
  expect(newRequestId(new Date(0))).toBe("uptime-probe-0");
});

test("METRO-44 base URL: public https origins pass, loopback only with the flag, all else is bad-url", () => {
  expect(parseBaseUrl(" https://example.com/ ")).toBe("https://example.com");
  expect(parseBaseUrl("http://127.0.0.1:8080", true)).toBe("http://127.0.0.1:8080");
  const bad = [
    "not a url",
    "http://example.com",
    "http://127.0.0.1:8080",
    "https://user:pass@example.com",
    "https://example.com/path",
    "https://example.com?",
    "https://example.com#",
    "https://169.254.169.254",
    "https://0x7f.1",
    "https://[::1]",
    "https://app.localhost",
    "https://db.internal",
    "https://intranet",
  ];
  for (const text of bad) expect(() => parseBaseUrl(text), text).toThrow(ProbeFailure);
  expect(() => parseBaseUrl("http://localhost", true)).toThrow(ProbeFailure);
});

test("METRO-44 the CLI prints only the origin on a pass, and on a failure one fixed message, never the response", async () => {
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const previous = process.exitCode;
  try {
    process.exitCode = 0;
    const origin = serve(site());
    await uptimeProbeMain([], { ...LOOPBACK, PROBE_BASE_URL: origin });
    expect(process.exitCode).toBe(0);
    expect(log).toHaveBeenLastCalledWith(`Uptime probe passed for ${origin}`);

    const leaky: Route = () =>
      new Response(`{"leak":"${SECRET_MARKER}"}`, {
        status: 404,
        headers: { ...EXPECTED_VALUES, "x-request-id": SECRET_MARKER },
      });
    process.exitCode = 0;
    await uptimeProbeMain([serve(site({ api: leaky }))], LOOPBACK);
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith("Unknown API route did not return the error envelope.");
    expect(String(error.mock.calls.at(-1)?.[0])).toMatch(
      /^x-request-id sent to the API route: uptime-probe-[a-z0-9]+$/u,
    );

    // Configuration failures happen before any request: one line, no request id.
    process.exitCode = 0;
    await uptimeProbeMain([], { PROBE_BASE_URL: "   " });
    expect(process.exitCode).toBe(1);
    expect(error.mock.calls.at(-1)).toHaveLength(1);
    expect(String(error.mock.calls.at(-1)?.[0])).toContain("PRODUCTION_URL");
    // Loopback is refused without the flag, as a workflow would run it.
    await uptimeProbeMain([serve(site())], {});
    expect(String(error.mock.calls.at(-1)?.[0])).toContain("bare https origin");
    await uptimeProbeMain(["https://example.com/?token=abc"], {});
    expect(String(error.mock.calls.at(-1)?.[0])).toContain("bare https origin");

    // A fake fetch that throws a plain error still prints only a fixed message.
    const boom: ProbeFetch = () => {
      throw new Error(SECRET_MARKER);
    };
    await uptimeProbeMain(["https://example.com"], {}, { fetch: boom });
    expect(String(error.mock.calls.at(-2)?.[0])).toContain("could not connect");

    const printed = JSON.stringify([...log.mock.calls, ...error.mock.calls]);
    expect(printed).not.toContain(SECRET_MARKER);
    expect(printed).not.toContain("token=abc");
  } finally {
    process.exitCode = previous ?? 0;
    log.mockRestore();
    error.mockRestore();
  }
});

test("METRO-44 a scheduled run with no PRODUCTION_URL skips the job; a dispatch never does", () => {
  // Job level, not a step-level exit 0: a skipped job is shown as Skipped, sends no notification and is not counted.
  // The skip applies to the schedule only, so a dispatch with no URL reaches the script, which fails it.
  const doc: unknown = Bun.YAML.parse(readFileSync(".github/workflows/uptime-probe.yml", "utf8"));
  const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? doc["jobs"] : {};
  const probeJob = isRecord(jobs["probe"]) ? jobs["probe"] : {};
  expect(probeJob["if"]).toBe(
    "${{ github.event_name != 'schedule' || vars.PRODUCTION_URL != '' }}",
  );
  expect(JSON.stringify(probeJob["steps"])).not.toMatch(/exit 0|continue-on-error/u);
});
