import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expectRejection } from "../lib/test-support";
import {
  extractWorkerUrl,
  previewMain,
  previewWorkerName,
  runPreviewCli,
  smokePreview,
} from "./preview";

const SHA = "0123456789abcdef0123456789abcdef01234567";
const base = "https://metro-scaffold-pr-7.example.workers.dev";

interface Routes {
  page?: Response;
  missing?: Response;
}
const envelope = (headers: Record<string, string>) =>
  new Response(JSON.stringify({ error: { code: "not_found", message: "x" } }), {
    status: 404,
    headers: { "content-type": "application/json", ...headers },
  });
const good = (): Required<Routes> => ({
  page: new Response("<html></html>", { headers: { "content-type": "text/html" } }),
  missing: envelope({ "x-request-id": "request-id-1", "x-preview-sha": SHA }),
});
const serve = (routes: Routes) => {
  const table = { ...good(), ...routes };
  return (input: string) =>
    Promise.resolve(
      input.endsWith("/api/does-not-exist") ? table.missing.clone() : table.page.clone(),
    );
};
const fast = { attempts: 1, delayMs: 0 };

test("METRO-13 worker names accept only positive integers", () => {
  expect(previewWorkerName("7")).toBe("metro-scaffold-pr-7");
  for (const bad of ["", "0", "07", "1; rm", "1234567890"])
    expect(() => previewWorkerName(bad)).toThrow("positive integer");
});

test("METRO-13 the URL must belong to the Worker that was deployed", () => {
  const output = `Uploaded\nhttps://other.acct.workers.dev\nhttps://metro-scaffold-pr-7.acct.workers.dev\n`;
  expect(extractWorkerUrl(output, "metro-scaffold-pr-7")).toBe(
    "https://metro-scaffold-pr-7.acct.workers.dev",
  );
  expect(() => extractWorkerUrl("https://other.acct.workers.dev", "metro-scaffold-pr-7")).toThrow(
    "No workers.dev URL",
  );
});

test("METRO-13 smoke passes for a healthy preview serving the checked commit, after retrying an unresolvable hostname", async () => {
  const requested: string[] = [];
  const healthy = serve({});
  const flaky = (input: string) => {
    requested.push(input);
    return requested.length <= 1 ? Promise.reject(new TypeError("ENOTFOUND")) : healthy(input);
  };
  await smokePreview(`${base}/`, SHA, { attempts: 2, delayMs: 0, fetch: flaky });
  expect(requested).toEqual([`${base}/`, `${base}/`, `${base}/api/does-not-exist`]);
});

test("METRO-13 smoke fails visibly for each broken observation", async () => {
  const cases: [Routes, string][] = [
    [{ page: new Response("", { status: 500 }) }, "GET / returned 500"],
    [
      { page: new Response("{}", { headers: { "content-type": "application/json" } }) },
      "did not return HTML",
    ],
    [{ missing: envelope({ "x-preview-sha": SHA }) }, "no x-request-id"],
    [
      { missing: envelope({ "x-request-id": "r", "x-preview-sha": "f".repeat(40) }) },
      "expected the checked commit",
    ],
    [{ missing: new Response("{}", { status: 200 }) }, "not 404"],
  ];
  for (const [routes, message] of cases)
    await expectRejection(smokePreview(base, SHA, { ...fast, fetch: serve(routes) }), message);
  await expectRejection(
    smokePreview(base, SHA, {
      attempts: 2,
      delayMs: 0,
      fetch: () => Promise.reject(new TypeError("x")),
    }),
    "after 2 attempts",
  );
});

test("METRO-13 the CLI runs each command, records step outputs and fails the step on error", async () => {
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const directory = await mkdtemp(join(tmpdir(), "metro-preview-main-"));
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    const output = join(directory, "output");
    await previewMain(["name"], { PR_NUMBER: "9", GITHUB_OUTPUT: output });
    const log3 = join(directory, "deploy.log");
    await writeFile(log3, "ok https://metro-scaffold-pr-3.acct.workers.dev done");
    await previewMain(["url", log3, "metro-scaffold-pr-3"], { GITHUB_OUTPUT: output });
    const deployments = join(directory, "deployments.json");
    await writeFile(deployments, '[{"id":"a"},{"id":"b"}]');
    await previewMain(["deployments", deployments], { GITHUB_OUTPUT: output });
    expect(await readFile(output, "utf8")).toBe(
      "name=metro-scaffold-pr-9\nurl=https://metro-scaffold-pr-3.acct.workers.dev\ndeployments=2\n",
    );
    await previewMain(["secrets"], { CLOUDFLARE_API_TOKEN: "a", CLOUDFLARE_ACCOUNT_ID: "b" });
    expect(process.exitCode).toBe(0);
    await previewMain(["secrets"], { CLOUDFLARE_API_TOKEN: "  " });
    expect(process.exitCode).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain(
      'Missing CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in the GitHub environment "preview"',
    );
    await writeFile(deployments, '{"id":"a"}');
    await expectRejection(runPreviewCli(["deployments", deployments], {}), "JSON array");
    for (const args of [["bogus"], ["url"], ["deployments"], ["smoke"]])
      await expectRejection(runPreviewCli(args, {}));
  } finally {
    process.exitCode = previous ?? 0;
    log.mockRestore();
    error.mockRestore();
    await rm(directory, { recursive: true, force: true });
  }
});

test("METRO-13 the smoke command uses the network fetch and reports the URL", async () => {
  const realFetch = globalThis.fetch;
  // Reflect.set: Bun's and Node's Response types differ, and this stub only needs to behave like fetch.
  Reflect.set(
    globalThis,
    "fetch",
    Object.assign((input: string) => serve({})(input), { preconnect: () => {} }),
  );
  try {
    expect(await runPreviewCli(["smoke", base, SHA], {})).toContain(base);
  } finally {
    Reflect.set(globalThis, "fetch", realFetch);
  }
});
