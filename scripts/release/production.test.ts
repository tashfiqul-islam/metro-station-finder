import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withFakeGh } from "../lib/fake-gh";
import { expectRejection } from "../lib/test-support";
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
};
const URL = "https://metro.example.com";

test("METRO-57 the production Worker is the config name and can never be a preview Worker", () => {
  expect(PRODUCTION_WORKER).toBe("metro-scaffold");
  expect(() => assertProductionWorker("metro-scaffold")).not.toThrow();
  for (const bad of ["metro-scaffold-pr-7", "metro-scaffold-preview", ""])
    expect(() => assertProductionWorker(bad)).toThrow("production Worker");
});

test("METRO-57 the gate fails closed unless the owner enabled production deploys, and never reads credentials", () => {
  // `ok` holds no Cloudflare secret: the guard passes without one, so no secret reaches repository code.
  expect(checkDeployRequest(ok)).toEqual({ kind: "tag", ref: "v1.0.0" });
  for (const value of [undefined, "false", "TRUE", " true"])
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
    ["tag", "1.0.0"],
    ["branch", "feature/metro-rebuild"],
    ["branch", "master"],
    ["pull_request", "main"],
  ];
  for (const [type, name] of refused)
    expect(() => checkDeployRequest({ ...ok, REF_TYPE: type, REF_NAME: name })).toThrow(
      "not allowed",
    );
});

test("METRO-57 the production URL must be a bare https origin that is not a preview Worker", () => {
  for (const url of [
    "http://metro.example.com",
    "https://metro.example.com/path",
    "https://user@metro.example.com",
    "https://metro-scaffold-pr-7.acct.workers.dev",
    "not a url",
  ])
    expect(() => checkDeployRequest({ ...ok, PRODUCTION_URL: url })).toThrow("PRODUCTION_URL");
});

test("METRO-57 the release label is derived from digits and hex only and differs per attempt", () => {
  expect(releaseLabel(SHA, "12345", "2")).toBe("0123456789ab-12345-2");
  expect(() => releaseLabel("zz", "1")).toThrow("commit SHA");
  expect(() => releaseLabel(SHA, "1; rm")).toThrow("run id");
  expect(() => releaseLabel(SHA, "1", "x")).toThrow("run attempt");
});

test("METRO-57 the uploaded version id comes from the Wrangler output file for this Worker", () => {
  const line = (extra: object) =>
    JSON.stringify({
      type: "version-upload",
      worker_name: PRODUCTION_WORKER,
      version_id: NEW,
      ...extra,
    });
  expect(uploadedVersionId(`${JSON.stringify({ type: "wrangler-session" })}\n${line({})}\n`)).toBe(
    NEW,
  );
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
  const split = [
    { version_id: OLD, percentage: 90 },
    { version_id: NEW, percentage: 10 },
  ];
  // `deployments list --json` is a bare array sorted oldest first (wrangler 4.156.0 source), so its
  // first element is NOT the current deployment; only the single object of `deployments status` is read.
  for (const [bad, reason] of [
    [JSON.stringify([deployment(one)]), "single deployment"],
    ["null", "lists no versions"],
    [JSON.stringify(deployment(split)), "gradual deployment"],
    [
      JSON.stringify(deployment([{ version_id: "x", percentage: 100 }])),
      "not a single valid version",
    ],
  ] as const)
    expect(() => currentVersionId(bad)).toThrow(reason);
});

test("METRO-57 the override header targets the production Worker and a valid version id only", () => {
  expect(versionOverrideHeader(NEW)).toEqual({
    "Cloudflare-Workers-Version-Overrides": `${PRODUCTION_WORKER}="${NEW}"`,
  });
  expect(() => versionOverrideHeader('x"; y="z')).toThrow("version id");
});

test("METRO-57 the CLI wires guard, version and current, and productionMain writes step outputs or fails the step", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-production-"));
  const out = join(dir, "output");
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const before = process.exitCode;
  try {
    expect(await runProductionCli(["guard"], ok)).toContain("v1.0.0");
    const upload = join(dir, "upload.ndjson");
    await writeFile(
      upload,
      JSON.stringify({ type: "version-upload", worker_name: PRODUCTION_WORKER, version_id: NEW }),
    );
    expect(await runProductionCli(["version", upload], {})).toBe(NEW);
    const status = join(dir, "status.json");
    await writeFile(status, JSON.stringify({ versions: [{ version_id: OLD, percentage: 100 }] }));
    expect(await runProductionCli(["current", status], {})).toBe(OLD);
    for (const args of [["version"], ["nope"]]) await expectRejection(runProductionCli(args, {}));

    await productionMain(["label"], { GITHUB_SHA: SHA, GITHUB_RUN_ID: "9", GITHUB_OUTPUT: out });
    expect(await readFile(out, "utf8")).toBe("label=0123456789ab-9-1\n");
    expect(process.exitCode).toBe(before);
    await productionMain(["guard"], {});
    expect(process.exitCode).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("PRODUCTION_DEPLOY_ENABLED"));
  } finally {
    process.exitCode = before;
    log.mockRestore();
    error.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

/** A key-shaped string built at run time, so no key-like text sits in the source (planning#173). */
const FAKE_MAPS_KEY = `AIza${"x".repeat(35)}`;
const ENTRY = "/assets/index-abc123.js";
const CHUNK = "/assets/maps-def456.js";

/**
 * A production that serves the page, its scripts and the 404 envelope. `bundle` is the entry script text;
 * `chunk`, when given, is a modulepreload chunk's text.
 */
function production(
  bundle: string,
  seen: (Record<string, string> | undefined)[] = [],
  chunk?: string,
) {
  return (url: string, init?: { headers?: Record<string, string> }) => {
    seen.push(init?.headers);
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
    if (url.endsWith(".js"))
      return Promise.resolve(
        new Response(url.endsWith(CHUNK) ? chunk : bundle, {
          headers: { "content-type": "text/javascript" },
        }),
      );
    const preload = chunk === undefined ? "" : `<link rel="modulepreload" href="${CHUNK}">`;
    return Promise.resolve(
      new Response(`<html><script type="module" src="${ENTRY}"></script>${preload}</html>`, {
        headers: { "content-type": "text/html" },
      }),
    );
  };
}

const smoke = (args: string[], fetch: ReturnType<typeof production>) =>
  runProductionCli(["smoke", URL, ...args], {}, { attempts: 1, delayMs: 0, fetch });

test("METRO-92 a healthy production passes the smoke, and a version override reaches every request", async () => {
  const seen: (Record<string, string> | undefined)[] = [];
  expect(await smoke([SHA], production(`var k="${FAKE_MAPS_KEY}"`, seen))).toBe(
    `Smoke passed for ${URL}`,
  );
  expect(seen).toEqual([undefined, undefined, undefined]);
  seen.length = 0;
  await smoke(["", NEW], production(`var k="${FAKE_MAPS_KEY}"`, seen));
  // No commit named: no key check, so no script request (planning#173).
  expect(seen).toEqual(Array.from({ length: 2 }, () => versionOverrideHeader(NEW)));
  await expectRejection(runProductionCli(["smoke", "http://x.test", SHA], {}), "PRODUCTION_URL");
});

test("planning#173 the production smoke fails when the built bundle has no Maps key, and never prints a value", async () => {
  // A blank build leaves nothing key-shaped; a short or other-shaped string is not a key either.
  for (const bundle of [
    'var k=""',
    'var k="fake-key-for-tests"',
    `var k="AIza${"x".repeat(34)}"`,
  ]) {
    const failure = await smoke([SHA], production(bundle)).catch((error: unknown) => String(error));
    expect(failure).toContain("The built bundle contains no Google Maps API key");
    expect(failure).not.toContain(bundle);
  }
  // The key may sit in a modulepreload chunk only, and the pass message holds no key text.
  const passed = await smoke([SHA], production("var a=1", [], `var k="${FAKE_MAPS_KEY}"`));
  expect(passed).toBe(`Smoke passed for ${URL}`);
  // After a rollback (no commit named) a bundle with no key passes.
  expect(await smoke([], production('var k=""'))).toBe(`Smoke passed for ${URL}`);
});

test("planning#173 the production smoke fails when the page lists no entry script or the script is missing", async () => {
  await expectRejection(
    smoke(
      [SHA],
      async () => new Response("<html></html>", { headers: { "content-type": "text/html" } }),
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
  await expectRejection(smoke([SHA], gone), `GET ${ENTRY} returned 404`);
});

test("METRO-92 the real gh runner returns gh's output and surfaces its failure", async () => {
  await withFakeGh(() => {
    expect(runGh(["api", "repos/o/r"])).toMatch(/^listing .*api repos\/o\/r$/u);
    process.env["FAKE_GH"] = "fail";
    expect(() => runGh(["api", "repos/o/r"])).toThrow("Command failed");
  });
}, 60000);
