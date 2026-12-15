import { expectRejection } from "../lib/test-support";
import {
  checkCloudflareToken,
  cloudflareTokenCheckMain,
  type Deps,
  type FetchedResponse,
  type TokenCheckConfig,
} from "./cloudflare-token-check";

const SECRET = "cfat_super-secret-token-value";
const ACCOUNT = "0123456789abcdef0123456789abcdef";
const NOW = new Date("2026-11-04T00:00:00Z");
const DAY = 86_400_000;
const ACCOUNT_URL = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/tokens/verify`;
const USER_URL = "https://api.cloudflare.com/client/v4/user/tokens/verify";

const config: TokenCheckConfig = { token: SECRET, accountId: ACCOUNT, now: NOW };

const reply = (status: number, body: unknown = {}): FetchedResponse => ({
  status,
  ok: status >= 200 && status < 300,
  json: () => Promise.resolve(body),
  text: () => Promise.resolve(""),
});
const iso = (days: number): string => new Date(NOW.getTime() + days * DAY).toISOString();
const verified = (status: string, expiresInDays?: number, extra: object = {}): unknown => ({
  success: true,
  result: {
    id: "ed17574386854bf78a67040be0a770b0",
    status,
    ...(expiresInDays === undefined ? {} : { expires_on: iso(expiresInDays) }),
    ...extra,
  },
});

interface Harness {
  deps: Deps;
  logs: string[];
  calls: { url: string; auth: string | undefined }[];
}
function harness(routes: Record<string, () => FetchedResponse>): Harness {
  const logs: string[] = [];
  const calls: Harness["calls"] = [];
  return {
    logs,
    calls,
    deps: {
      log: (m) => logs.push(m),
      fetch: (url, init) => {
        calls.push({ url, auth: init?.headers?.["authorization"] });
        const route = routes[url];
        if (route === undefined) throw new Error(`unexpected request ${url}`);
        return Promise.resolve(route());
      },
    },
  };
}
const accountOnly = (res: () => FetchedResponse): Harness => harness({ [ACCOUNT_URL]: res });

async function failureOf(promise: Promise<unknown>): Promise<string> {
  const reason = await promise.then(
    () => null,
    (r: unknown) => r,
  );
  if (!(reason instanceof Error)) throw new Error("Expected an Error rejection");
  return reason.message;
}

// Start every test from a known exit code (assertions below read it) and leave none behind: the
// suite runs in a random order, so no test may rely on a previous test or an earlier afterEach.
beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  process.exitCode = 0;
});

test("METRO-33 a valid token passes, reports the days left, and sends only the trimmed token in the header", async () => {
  const h = accountOnly(() => reply(200, verified("active", 29, { not_before: iso(-3) })));
  const result = await checkCloudflareToken(
    { ...config, token: `${SECRET}\r\n`, accountId: ` ${ACCOUNT}\n` },
    h.deps,
  );
  expect(result).toEqual({ status: "active", daysRemaining: 29 });
  expect(h.calls).toEqual([{ url: ACCOUNT_URL, auth: `Bearer ${SECRET}` }]);
  expect(h.logs.join("\n")).toContain("29 days");
  expect(h.logs.join("\n")).not.toContain(SECRET);
  const noExpiry = accountOnly(() => reply(200, verified("active")));
  expect(await checkCloudflareToken(config, noExpiry.deps)).toEqual({
    status: "active",
    daysRemaining: null,
  });
  expect(noExpiry.logs.join("\n")).toContain("no expiry");
});

test("METRO-33 a user-owned token that the account endpoint rejects is verified on the user endpoint", async () => {
  const h = harness({
    [ACCOUNT_URL]: () => reply(403),
    [USER_URL]: () => reply(200, verified("active", 60)),
  });
  expect(await checkCloudflareToken(config, h.deps)).toEqual({
    status: "active",
    daysRemaining: 60,
  });
  expect(h.calls.map((c) => c.url)).toEqual([ACCOUNT_URL, USER_URL]);
});

test("METRO-33 METRO-174 a token that is not active, not yet valid, expired or near expiry fails", async () => {
  const cases: [unknown, string][] = [
    [verified("expired", 100), 'status is "expired"'],
    [verified("disabled", 100), 'status is "disabled"'],
    [verified("active", 90, { not_before: iso(2) }), `token not valid until ${iso(2)}`],
    [verified("active", -2), "already expired"],
    [verified("active", 14), "within 14 days"],
  ];
  for (const [body, reason] of cases)
    await expectRejection(
      checkCloudflareToken(config, accountOnly(() => reply(200, body)).deps),
      reason,
    );
  await checkCloudflareToken(config, accountOnly(() => reply(200, verified("active", 15))).deps);
  // An unknown status word fails without echoing it.
  const marker = "leaked-response-text-marker";
  const message = await failureOf(
    checkCloudflareToken(config, accountOnly(() => reply(200, verified(marker, 100))).deps),
  );
  expect(message).toContain("status is unexpected");
  expect(message).not.toContain(marker);
});

test("METRO-33 rejected tokens and server errors fail with the status codes and without the secret", async () => {
  for (const status of [401, 403]) {
    const leaky = () => reply(status, { errors: [{ code: 1000, message: SECRET }] });
    const h = harness({ [ACCOUNT_URL]: leaky, [USER_URL]: leaky });
    const message = await failureOf(checkCloudflareToken(config, h.deps));
    expect(message).toContain(String(status));
    expect(message).not.toContain(SECRET);
    expect(h.logs.join("\n")).not.toContain(SECRET);
  }
  const fallbackDown = harness({
    [ACCOUNT_URL]: () => reply(401),
    [USER_URL]: () => reply(502, { errors: [{ message: SECRET }] }),
  });
  const both = await failureOf(checkCloudflareToken(config, fallbackDown.deps));
  expect(both).toContain("502");
  expect(both).toContain("401");
  // A server error does not fall back.
  const down = accountOnly(() => reply(503));
  await expectRejection(checkCloudflareToken(config, down.deps), "503");
  expect(down.calls).toHaveLength(1);
});

test("METRO-33 malformed responses fail visibly without echoing their text", async () => {
  for (const body of [
    null,
    { success: false, errors: [{ code: 1000, message: "x" }], result: {} },
    { success: true, result: { status: 5 } },
    { success: true, result: { status: "active", expires_on: "not a date" } },
    { success: true, result: { status: "active", not_before: 5 } },
  ]) {
    const h = accountOnly(() => reply(200, body));
    await expectRejection(checkCloudflareToken(config, h.deps), "Cloudflare token verify");
  }
  const notJson = accountOnly(() => ({
    ...reply(200),
    json: () => Promise.reject(new Error(`bad json near ${SECRET}`)),
  }));
  const message = await failureOf(checkCloudflareToken(config, notJson.deps));
  expect(message).toContain("not JSON");
  expect(message).not.toContain(SECRET);
});

test("METRO-33 every request carries a timeout, and a timeout or network failure is reported without the secret", async () => {
  const signals: (AbortSignal | undefined)[] = [];
  await checkCloudflareToken(config, {
    log: () => {},
    fetch: (url, init) => {
      signals.push(init?.signal);
      return Promise.resolve(url === ACCOUNT_URL ? reply(401) : reply(200, verified("active", 60)));
    },
  });
  expect(signals).toHaveLength(2);
  for (const signal of signals) expect(signal).toBeInstanceOf(AbortSignal);
  const hanging: Deps = {
    log: () => {},
    fetch: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      }),
  };
  const timedOut = await failureOf(checkCloudflareToken({ ...config, timeoutMs: 20 }, hanging));
  expect(timedOut).toContain("request timed out after 0.02 s");
  const network = await failureOf(
    checkCloudflareToken(config, {
      log: () => {},
      fetch: () => Promise.reject(new Error(`connect failed with ${SECRET}`)),
    }),
  );
  expect(network).toContain("request failed");
  expect(`${timedOut}${network}`).not.toContain(SECRET);
});

test("METRO-33 the entry point passes on a good token and fails with a clear message on a bad or missing one", async () => {
  const errors = jest.spyOn(console, "error").mockImplementation(() => {});
  const logs = jest.spyOn(console, "log").mockImplementation(() => {});
  const network = jest.spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(() => Promise.resolve(Response.json(verified("active", 90))), {
      preconnect: () => {},
    }),
  );
  try {
    const env = { CLOUDFLARE_API_TOKEN: SECRET, CLOUDFLARE_ACCOUNT_ID: ACCOUNT };
    // The default dependencies are the real fetch and console.
    await cloudflareTokenCheckMain(env);
    expect(process.exitCode).toBe(0);
    expect(logs.mock.calls.flat().join("\n")).toContain("expires in");
    const bad = accountOnly(() => reply(200, verified("active", 3)));
    await cloudflareTokenCheckMain(env, bad.deps, NOW);
    expect(process.exitCode).toBe(1);
    expect(errors.mock.calls.flat().join("\n")).toContain("3 days");
    await cloudflareTokenCheckMain({ ...env, CLOUDFLARE_ACCOUNT_ID: "  " }, bad.deps, NOW);
    expect(errors.mock.calls.flat().join("\n")).toContain("CLOUDFLARE_ACCOUNT_ID is required");
    expect(errors.mock.calls.flat().join("\n")).not.toContain(SECRET);
  } finally {
    network.mockRestore();
    logs.mockRestore();
    errors.mockRestore();
  }
});
