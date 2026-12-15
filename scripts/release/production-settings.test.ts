import { expectRejection } from "../lib/test-support";
import { type SettingsInput, evaluateSettings, runProductionCli } from "./production";

const OWNER_ID = 4242;
const owner = { login: "tashfiqul-islam", id: OWNER_ID, type: "User" };
const reviewerEntry = (id: number, login: string, type = "User") => ({
  type,
  reviewer: { id, login, type },
});
const environmentWith = (entries: unknown[], extra: object = {}) => ({
  can_admins_bypass: true,
  protection_rules: [{ type: "required_reviewers", reviewers: entries }],
  deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  ...extra,
});
const secretsOf = (...names: string[]) => ({
  total_count: names.length,
  secrets: names.map((name) => ({ name })),
});
const variablesOf = (...names: string[]) => ({
  total_count: names.length,
  variables: names.map((name) => ({ name })),
});
const policiesOf = (...entries: [string, string][]) => ({
  total_count: entries.length,
  branch_policies: entries.map(([name, type]) => ({ name, type })),
});

const goodSettings = (): SettingsInput => ({
  owner,
  environment: environmentWith([reviewerEntry(OWNER_ID, "tashfiqul-islam")]),
  policies: policiesOf(["v*", "tag"], ["main", "branch"]),
  repoSecrets: secretsOf("UNRELATED_KEY"),
  repoVariables: variablesOf("PRODUCTION_URL"),
  organizationSecrets: secretsOf(),
  organizationVariables: variablesOf(),
  environmentSecrets: secretsOf("CLOUDFLARE_API_TOKEN"),
  environmentVariables: variablesOf("CLOUDFLARE_ACCOUNT_ID"),
});

function failures(change: Partial<SettingsInput>): string {
  const result = evaluateSettings({ ...goodSettings(), ...change });
  expect(result.ok).toBe(false);
  return result.lines.filter((line) => line.startsWith("FAIL ")).join("\n");
}

test("METRO-57 the settings check passes for the intended configuration and reports admin bypass", () => {
  const result = evaluateSettings(goodSettings());
  expect(result.ok).toBe(true);
  expect(result.lines.every((line) => line.startsWith("PASS "))).toBe(true);
  expect(result.lines.join("\n")).toContain("PASS admin bypass: can_admins_bypass=true");
});

test("METRO-57 only the owner as a User, matched by id, may be the required reviewer", () => {
  const cases: [unknown[], string][] = [
    [[], "required reviewer"],
    [[reviewerEntry(1, "tashfiqul-islam")], "required reviewer"],
    [[reviewerEntry(OWNER_ID, "someone")], "required reviewer"],
    [[reviewerEntry(OWNER_ID, "tashfiqul-islam"), reviewerEntry(77, "", "Team")], "Team"],
    [[reviewerEntry(OWNER_ID, "tashfiqul-islam"), reviewerEntry(9, "other")], "required reviewer"],
    [["x"], "required reviewer"],
  ];
  for (const [entries, text] of cases)
    expect(failures({ environment: environmentWith(entries) })).toContain(text);
  expect(failures({ owner: null })).toContain("FAIL required reviewer");
});

test("METRO-57 the settings check fails for each missing or unsafe setting", () => {
  const cases: [Partial<SettingsInput>, string][] = [
    [
      {
        environment: environmentWith([reviewerEntry(OWNER_ID, "tashfiqul-islam")], {
          deployment_branch_policy: null,
        }),
      },
      "custom",
    ],
    [{ policies: policiesOf(["main", "branch"]) }, "v*"],
    [{ policies: policiesOf(["v*", "tag"]) }, "main"],
    [{ policies: policiesOf(["v*", "tag"], ["main", "branch"], ["*", "branch"]) }, "unexpected"],
    [{ repoSecrets: secretsOf("CLOUDFLARE_API_TOKEN") }, "no repository secret"],
    [{ repoVariables: variablesOf("CLOUDFLARE_ACCOUNT_ID") }, "no repository variable"],
    [{ organizationSecrets: secretsOf("CLOUDFLARE_API_TOKEN") }, "no organization secret"],
    [{ organizationVariables: variablesOf("CLOUDFLARE_ACCOUNT_ID") }, "no organization variable"],
    [{ environmentSecrets: secretsOf() }, "environment secret"],
    [{ environmentVariables: variablesOf() }, "environment variable"],
    [
      {
        environment: environmentWith([reviewerEntry(OWNER_ID, "tashfiqul-islam")], {
          can_admins_bypass: "yes",
        }),
      },
      "admin bypass",
    ],
  ];
  for (const [change, text] of cases) expect(failures(change)).toContain(text);
});

test("METRO-57 an incomplete page never passes: a Cloudflare name may sit beyond the first page", () => {
  const truncated = {
    total_count: 150,
    secrets: Array.from({ length: 3 }, (_, i) => ({ name: `NAME_${i}` })),
  };
  expect(failures({ repoSecrets: truncated })).toContain("incomplete");
  const policies = { ...policiesOf(["v*", "tag"], ["main", "branch"]), total_count: 150 };
  expect(failures({ policies })).toContain("incomplete");
});

const ORG_PATH = "repos/o/r/actions/organization-secrets?per_page=100";
const ENV_PATH = "repos/o/r/environments/production";

function fakeGh(overrides: Record<string, unknown> = {}) {
  const good = goodSettings();
  const answers: Record<string, unknown> = {
    "users/tashfiqul-islam": good.owner,
    [ENV_PATH]: good.environment,
    "repos/o/r/environments/production/deployment-branch-policies?per_page=100": good.policies,
    "repos/o/r/actions/secrets?per_page=100": good.repoSecrets,
    "repos/o/r/actions/variables?per_page=100": good.repoVariables,
    [ORG_PATH]: good.organizationSecrets,
    "repos/o/r/actions/organization-variables?per_page=100": good.organizationVariables,
    "repos/o/r/environments/production/secrets?per_page=100": good.environmentSecrets,
    "repos/o/r/environments/production/variables?per_page=100": good.environmentVariables,
    ...overrides,
  };
  const calls: string[][] = [];
  const gh = (args: readonly string[]): string => {
    calls.push([...args]);
    const answer = answers[args[1] ?? ""];
    if (answer === undefined) throw new Error("HTTP 404: not found");
    if (answer instanceof Error) throw answer;
    return JSON.stringify(answer);
  };
  return { gh, calls };
}

const checkSettings = (overrides: Record<string, unknown> = {}) =>
  runProductionCli(["check-settings", "o/r"], {}, {}, fakeGh(overrides).gh);

test("METRO-57 check-settings makes nine read-only gh api calls and prints PASS lines", async () => {
  const { gh, calls } = fakeGh();
  const output = await runProductionCli(["check-settings", "o/r"], {}, {}, gh);
  expect(output.split("\n").every((line) => line.startsWith("PASS "))).toBe(true);
  expect(calls).toHaveLength(9);
  expect(calls.every((call) => call.length === 2 && call[0] === "api")).toBe(true);
  await expectRejection(
    runProductionCli(["check-settings", "bad repo; x"], {}, {}, gh),
    "owner/repo",
  );
});

/**
 * What `execFileSync("gh", ...)` throws for a failed call: message, stderr text and the JSON body on stdout.
 * The JSON body is SYNTHETIC (shaped like GitHub's error body, not a recorded response); the stderr line
 * `gh: Validation Failed (HTTP 422)` is the text observed live on 2026-11-05.
 */
function ghFailure(status: number, message: string): Error {
  const body = JSON.stringify({ message, status: String(status) });
  return Object.assign(new Error(`Command failed: gh api x\ngh: ${message} (HTTP ${status})\n`), {
    stderr: `gh: ${message} (HTTP ${status})\n`,
    stdout: body,
  });
}
const withStderr = (stderr: string | Buffer, stdout: string | Buffer = ""): Error =>
  Object.assign(new Error("Command failed: gh api x"), { stderr, stdout });

test("METRO-66 a 422 Validation Failed or a 404 on the organization endpoints means no organization", async () => {
  // Observed live 2026-11-05 on a personal-account repository.
  for (const error of [
    ghFailure(422, "Validation Failed"),
    ghFailure(404, "Not Found"),
    new Error("gh: Validation Failed (HTTP 422)"),
    withStderr(Buffer.from("gh: Validation Failed (HTTP 422)\n"), Buffer.from("{}")),
  ]) {
    const output = await checkSettings({
      [ORG_PATH]: error,
      "repos/o/r/actions/organization-variables?per_page=100": error,
    });
    expect(output.split("\n").every((line) => line.startsWith("PASS "))).toBe(true);
    expect(output).toContain("PASS no organization secret");
  }
});

test("METRO-57 METRO-66 any other failed read fails closed with gh's exact status line", async () => {
  const cases: [string, Error, string][] = [
    [ENV_PATH, new Error("HTTP 500: boom"), "FAIL read repos/o/r/environments/production"],
    // A 422 or 404 on a non-organization endpoint is still a FAIL.
    [ENV_PATH, ghFailure(404, "Not Found"), "FAIL read repos/o/r/environments/production"],
    [
      "repos/o/r/actions/secrets?per_page=100",
      ghFailure(422, "Validation Failed"),
      "FAIL read repos/o/r/actions/secrets",
    ],
    [
      ORG_PATH,
      ghFailure(403, "Forbidden"),
      "FAIL read repos/o/r/actions/organization-secrets: gh: Forbidden (HTTP 403)",
    ],
    [ORG_PATH, new Error("HTTP 4220 Validation Failed"), "FAIL read"],
    [
      ORG_PATH,
      withStderr("To get started with GitHub CLI, please run:  gh auth login\n"),
      "gh auth login",
    ],
    // A 403 whose (synthetic) JSON body says Validation Failed.
    [
      ORG_PATH,
      withStderr("gh: Forbidden (HTTP 403)\n", '{"message":"Validation Failed","status":"422"}'),
      "gh: Forbidden (HTTP 403)",
    ],
    // A 500 whose text contains HTTP 422, and a 404 inside a longer non-404 message.
    [
      ORG_PATH,
      withStderr("gh: upstream said HTTP 422 Validation Failed (HTTP 500)\n"),
      "(HTTP 500)",
    ],
    [ORG_PATH, withStderr("gh: Not Found (HTTP 404) while proxying (HTTP 502)\n"), "(HTTP 502)"],
    [
      ORG_PATH,
      withStderr("gh: Validation Failed for field (HTTP 422)\n"),
      "Validation Failed for field",
    ],
    // Decision: fail closed. A 422 with empty stderr and the status only in stdout JSON is not trusted.
    [ORG_PATH, withStderr("", '{"message":"Validation Failed","status":"422"}'), "FAIL read"],
    [ORG_PATH, withStderr(Buffer.from("gh: Forbidden (HTTP 403)\n")), "gh: Forbidden (HTTP 403)"],
  ];
  for (const [path, error, expected] of cases)
    await expectRejection(checkSettings({ [path]: error }), expected);
});
