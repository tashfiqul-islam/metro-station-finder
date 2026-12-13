import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withFakeGh } from "../lib/fake-gh";
import { expectRejection } from "../lib/test-support";
import { previewWorkerName } from "./preview";
import {
  PRODUCTION_WORKER,
  assertProductionWorker,
  checkDeployRequest,
  currentVersionId,
  releaseLabel,
  runGh,
  runProductionCli,
  productionMain,
  uploadedVersionId,
  versionOverrideHeader,
} from "./production";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const OLD = "11111111-2222-4333-8444-555555555555";
const NEW = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const deployment = (versions: unknown) => ({ id: "d", versions });
const ok = {
  PRODUCTION_DEPLOY_ENABLED: "true",
  REF_TYPE: "tag",
  REF_NAME: "v1.0.0",
  PRODUCTION_URL: "https://metro.example.com",
  CLOUDFLARE_API_TOKEN: "t",
  CLOUDFLARE_ACCOUNT_ID: "a",
};

test("METRO-57 the production Worker is the config name and can never be a preview Worker", () => {
  expect(PRODUCTION_WORKER).toBe("metro-scaffold");
  expect(PRODUCTION_WORKER.startsWith("metro-scaffold-pr-")).toBe(false);
  expect(PRODUCTION_WORKER).not.toBe(previewWorkerName("1"));
  expect(() => assertProductionWorker("metro-scaffold")).not.toThrow();
  for (const bad of ["metro-scaffold-pr-7", "metro-scaffold-preview", "", "other"])
    expect(() => assertProductionWorker(bad)).toThrow("production Worker");
});

test("METRO-57 the gate fails closed unless the owner enabled production deploys", () => {
  expect(checkDeployRequest(ok)).toEqual({ kind: "tag", ref: "v1.0.0" });
  for (const value of [undefined, "", "false", "TRUE", "1", " true"])
    expect(() => checkDeployRequest({ ...ok, PRODUCTION_DEPLOY_ENABLED: value })).toThrow(
      "PRODUCTION_DEPLOY_ENABLED",
    );
});

test("METRO-57 only stable v* tags and the main branch may deploy", () => {
  expect(checkDeployRequest({ ...ok, REF_TYPE: "branch", REF_NAME: "main" })).toEqual({
    kind: "branch",
    ref: "main",
  });
  const refused: [string, string][] = [
    ["tag", "v1.0.0-rc.1"],
    ["tag", "v0.0.0-sync-test"],
    ["tag", "1.0.0"],
    ["tag", "v1.0"],
    ["branch", "feature/metro-rebuild"],
    ["branch", "master"],
    ["branch", "ticket/metro-57"],
    ["pull_request", "main"],
    ["", ""],
  ];
  for (const [type, name] of refused)
    expect(() => checkDeployRequest({ ...ok, REF_TYPE: type, REF_NAME: name })).toThrow(
      "not allowed",
    );
});

test("METRO-57 the production URL must be an https origin and the secrets must exist", () => {
  const bad = [
    "",
    "http://metro.example.com",
    "https://metro.example.com/path",
    "https://metro.example.com/?q=1",
    "https://user@metro.example.com",
    "https://metro-scaffold-pr-7.acct.workers.dev",
    "not a url",
  ];
  for (const url of bad)
    expect(() => checkDeployRequest({ ...ok, PRODUCTION_URL: url })).toThrow("PRODUCTION_URL");
});

test("METRO-57 the guard never reads credentials, so no secret reaches repository code", () => {
  const { CLOUDFLARE_API_TOKEN: _token, CLOUDFLARE_ACCOUNT_ID: _account, ...withoutSecrets } = ok;
  expect(checkDeployRequest(withoutSecrets)).toEqual({ kind: "tag", ref: "v1.0.0" });
});

test("METRO-57 the release label is derived from digits and hex only and differs per attempt", () => {
  expect(releaseLabel(SHA, "12345", "1")).toBe("0123456789ab-12345-1");
  expect(releaseLabel(SHA, "12345", "2")).toBe("0123456789ab-12345-2");
  expect(releaseLabel(SHA, "12345")).toBe("0123456789ab-12345-1");
  expect(() => releaseLabel("zz", "1")).toThrow("commit SHA");
  expect(() => releaseLabel(SHA, "1; rm")).toThrow("run id");
  expect(() => releaseLabel(SHA, "1", "x")).toThrow("run attempt");
});

test("METRO-57 the uploaded version id comes from the Wrangler output file for this Worker", () => {
  const line = (extra: object) =>
    JSON.stringify({
      type: "version-upload",
      version: 1,
      worker_name: PRODUCTION_WORKER,
      version_id: NEW,
      ...extra,
    });
  expect(uploadedVersionId(`${JSON.stringify({ type: "wrangler-session" })}\n${line({})}\n`)).toBe(
    NEW,
  );
  expect(() => uploadedVersionId("")).toThrow("version-upload");
  expect(() => uploadedVersionId(line({ worker_name: "metro-scaffold-pr-7" }))).toThrow(
    "version-upload",
  );
  expect(() => uploadedVersionId(line({ version_id: "not-a-uuid" }))).toThrow("version id");
  expect(() => uploadedVersionId(`${line({})}\n${line({ version_id: OLD })}`)).toThrow(
    "exactly one",
  );
  expect(() => uploadedVersionId("{not json")).toThrow("JSON");
});

test("METRO-57 the current version is the single one serving 100 percent", () => {
  const one = [{ version_id: OLD, percentage: 100 }];
  expect(currentVersionId(JSON.stringify(deployment(one)))).toBe(OLD);
  // `deployments list --json` is a bare array sorted oldest first (wrangler 4.156.0 source), so its
  // first element is NOT the current deployment; only the single object of `deployments status` is read.
  expect(() => currentVersionId(JSON.stringify([deployment(one)]))).toThrow("single deployment");
  expect(() =>
    currentVersionId(JSON.stringify({ result: { deployments: [deployment(one)] } })),
  ).toThrow("lists no versions");
  const split = [
    { version_id: OLD, percentage: 90 },
    { version_id: NEW, percentage: 10 },
  ];
  for (const [bad, reason] of [
    ["[]", "single deployment"],
    ["{}", "lists no versions"],
    ["null", "lists no versions"],
    [JSON.stringify(deployment(split)), "gradual deployment"],
    [
      JSON.stringify(deployment([{ version_id: "x", percentage: 100 }])),
      "not a single valid version",
    ],
    [JSON.stringify(deployment([])), "lists no versions"],
  ] as const)
    expect(() => currentVersionId(bad)).toThrow(reason);
  expect(() => currentVersionId(JSON.stringify(deployment(split)))).toThrow("gradual deployment");
});

test("METRO-57 the override header targets the production Worker and a valid version id only", () => {
  expect(versionOverrideHeader(NEW)).toEqual({
    "Cloudflare-Workers-Version-Overrides": `${PRODUCTION_WORKER}="${NEW}"`,
  });
  expect(() => versionOverrideHeader('x"; y="z')).toThrow("version id");
});

test("METRO-57 the CLI wires guard, label, version, current and smoke", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-production-"));
  try {
    expect(await runProductionCli(["guard"], ok)).toContain("v1.0.0");
    expect(await runProductionCli(["label"], { GITHUB_SHA: SHA, GITHUB_RUN_ID: "9" })).toBe(
      "0123456789ab-9-1",
    );
    const upload = join(dir, "upload.ndjson");
    await writeFile(
      upload,
      JSON.stringify({ type: "version-upload", worker_name: PRODUCTION_WORKER, version_id: NEW }),
    );
    expect(await runProductionCli(["version", upload], {})).toBe(NEW);
    const status = join(dir, "status.json");
    await writeFile(status, JSON.stringify({ versions: [{ version_id: OLD, percentage: 100 }] }));
    expect(await runProductionCli(["current", status], {})).toBe(OLD);
    for (const args of [["version"], ["current"], ["smoke"], ["nope"], []])
      await expectRejection(runProductionCli(args, {}));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("METRO-57 the production smoke is the preview smoke with a version override", async () => {
  const seen: { url: string; headers: Record<string, string> | undefined }[] = [];
  const result = await runProductionCli(
    ["smoke", "https://metro.example.com", SHA, NEW],
    {},
    {
      attempts: 1,
      delayMs: 0,
      fetch: (url, init) => {
        seen.push({ url, headers: init?.headers });
        return Promise.reject(new Error("offline"));
      },
    },
  ).catch((error: unknown) => String(error));
  expect(result).toContain("Smoke failed after 1 attempts");
  expect(seen[0]?.headers).toEqual(versionOverrideHeader(NEW));
  await expectRejection(runProductionCli(["smoke", "http://x.test", SHA], {}), "PRODUCTION_URL");
});

/** A key-shaped string built at run time, so no key-like text sits in the source (planning#173). */
const FAKE_MAPS_KEY = `AIza${"x".repeat(35)}`;
const ENTRY = "/assets/index-abc123.js";

/** A production that serves the page, its entry script and the 404 envelope; `bundle` is the script text. */
function production(bundle: string, seen: (Record<string, string> | undefined)[] = []) {
  return (url: string, init?: { headers?: Record<string, string> }) => {
    seen.push(init?.headers);
    const json = { headers: { "content-type": "application/json", "x-request-id": "r1" } };
    if (url.endsWith("/api/does-not-exist"))
      return Promise.resolve(
        new Response(JSON.stringify({ error: { code: "not_found", message: "x" } }), {
          status: 404,
          headers: { ...json.headers, "x-preview-sha": SHA },
        }),
      );
    if (url.endsWith(ENTRY))
      return Promise.resolve(
        new Response(bundle, { headers: { "content-type": "text/javascript" } }),
      );
    return Promise.resolve(
      new Response(`<html><script type="module" crossorigin src="${ENTRY}"></script></html>`, {
        headers: { "content-type": "text/html" },
      }),
    );
  };
}

test("METRO-92 a healthy production passes the smoke with and without a version override", async () => {
  const seen: (Record<string, string> | undefined)[] = [];
  const options = {
    attempts: 1,
    delayMs: 0,
    fetch: production(`var k="${FAKE_MAPS_KEY}"`, seen),
  };
  expect(await runProductionCli(["smoke", "https://metro.example.com", SHA], {}, options)).toBe(
    "Smoke passed for https://metro.example.com",
  );
  expect(seen).toEqual([undefined, undefined, undefined]);
  seen.length = 0;
  await runProductionCli(["smoke", "https://metro.example.com", "", NEW], {}, options);
  // No commit named: no key check, so no script request (planning#173).
  expect(seen).toEqual(Array.from({ length: 2 }, () => versionOverrideHeader(NEW)));
});

test("planning#173 the production smoke fails when the built bundle has no Maps key, and never prints a value", async () => {
  const options = { attempts: 1, delayMs: 0 };
  // A blank build leaves nothing key-shaped; a short or other-shaped string is not a key either.
  for (const bundle of [
    'var k=""',
    'var k="fake-key-for-tests"',
    `var k="AIza${"x".repeat(34)}"`,
  ]) {
    const failure = await runProductionCli(
      ["smoke", "https://metro.example.com", SHA],
      {},
      {
        ...options,
        fetch: production(bundle),
      },
    ).catch((error: unknown) => String(error));
    expect(failure).toContain("The built bundle contains no Google Maps API key");
    expect(failure).not.toContain(bundle);
  }
  // The same smoke passes once the bundle carries a key, and the failure message holds no key text.
  const passed = await runProductionCli(
    ["smoke", "https://metro.example.com", SHA],
    {},
    {
      ...options,
      fetch: production(`var k="${FAKE_MAPS_KEY}"`),
    },
  );
  expect(passed).not.toContain(FAKE_MAPS_KEY);
});

const noScript = () =>
  Promise.resolve(new Response("<html></html>", { headers: { "content-type": "text/html" } }));

test("planning#173 the smoke after a rollback (no commit) passes a bundle with no key, and one with a commit does not", async () => {
  const options = { attempts: 1, delayMs: 0, fetch: production('var k=""') };
  expect(await runProductionCli(["smoke", "https://metro.example.com"], {}, options)).toBe(
    "Smoke passed for https://metro.example.com",
  );
  await expectRejection(
    runProductionCli(["smoke", "https://metro.example.com", SHA], {}, options),
    "no Google Maps API key",
  );
});

test("planning#173 the key may sit in a modulepreload chunk only", async () => {
  const chunk = "/assets/maps-def456.js";
  const split = (url: string) => {
    const html = `<html><script type="module" crossorigin src="${ENTRY}"></script><link rel="modulepreload" crossorigin href="${chunk}"></html>`;
    if (url.endsWith("/api/does-not-exist"))
      return Promise.resolve(
        new Response(JSON.stringify({ error: { code: "not_found", message: "x" } }), {
          status: 404,
          headers: {
            "content-type": "application/json",
            "x-request-id": "r1",
            "x-preview-sha": SHA,
          },
        }),
      );
    const body = url.endsWith(chunk)
      ? `var k="${FAKE_MAPS_KEY}"`
      : url.endsWith(ENTRY)
        ? "var a=1"
        : html;
    return Promise.resolve(
      new Response(body, {
        headers: { "content-type": url.endsWith(".js") ? "text/javascript" : "text/html" },
      }),
    );
  };
  expect(
    await runProductionCli(
      ["smoke", "https://metro.example.com", SHA],
      {},
      { attempts: 1, delayMs: 0, fetch: split },
    ),
  ).toBe("Smoke passed for https://metro.example.com");
});

test("planning#173 the production smoke fails when the page lists no entry script or the script is missing", async () => {
  const options = { attempts: 1, delayMs: 0 };
  await expectRejection(
    runProductionCli(
      ["smoke", "https://metro.example.com", SHA],
      {},
      { ...options, fetch: noScript },
    ),
    "lists no /assets script",
  );
  const gone = (url: string) =>
    Promise.resolve(
      url.endsWith(ENTRY)
        ? new Response("", { status: 404 })
        : new Response(`<script src="${ENTRY}"></script>`, {
            headers: { "content-type": "text/html" },
          }),
    );
  await expectRejection(
    runProductionCli(["smoke", "https://metro.example.com", SHA], {}, { ...options, fetch: gone }),
    `GET ${ENTRY} returned 404`,
  );
});

test("METRO-92 the real gh runner returns gh's output and surfaces its failure", async () => {
  await withFakeGh(() => {
    expect(runGh(["api", "repos/o/r"])).toMatch(/^listing .*api repos\/o\/r$/u);
    process.env["FAKE_GH"] = "fail";
    expect(() => runGh(["api", "repos/o/r"])).toThrow("Command failed");
  });
}, 60000);

test("METRO-57 productionMain prints results, writes step outputs and fails the step on error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-production-"));
  const out = join(dir, "output");
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const before = process.exitCode;
  try {
    await productionMain(["label"], { GITHUB_SHA: SHA, GITHUB_RUN_ID: "9", GITHUB_OUTPUT: out });
    expect(await readFile(out, "utf8")).toBe("label=0123456789ab-9-1\n");
    expect(process.exitCode).toBe(before);
    await productionMain(["guard"], {});
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("PRODUCTION_DEPLOY_ENABLED"));
    expect(log).toHaveBeenCalledWith("0123456789ab-9-1");
  } finally {
    process.exitCode = before;
    log.mockRestore();
    error.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});
