import { expectRejection } from "../lib/test-support";
import {
  checkGithubSettings,
  EXPECTED_SETTINGS,
  githubSettingsMain,
  runGithubSettingsCli,
  type SettingsManifest,
} from "./github-settings";

const REPO = "o/r";
const PATHS = {
  actions: "repos/o/r/actions/permissions",
  codeScanning: "repos/o/r/code-scanning/default-setup",
  analyses:
    "repos/o/r/code-scanning/analyses?tool_name=CodeQL&ref=refs/heads/feature/metro-rebuild&per_page=1",
  repository: "repos/o/r",
  reporting: "repos/o/r/private-vulnerability-reporting",
  immutable: "repos/o/r/immutable-releases",
  alerts: "repos/o/r/vulnerability-alerts",
  fixes: "repos/o/r/automated-security-fixes",
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date();
const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY_MS).toISOString();
/** The newest CodeQL analysis on the ref, as `per_page=1` returns it (an array of one). */
const analysis = (createdAt: string): unknown[] => [
  { ref: "refs/heads/feature/metro-rebuild", tool: { name: "CodeQL" }, created_at: createdAt },
];

const goodAnswers = (): Record<string, unknown> => ({
  [PATHS.actions]: { enabled: true, allowed_actions: "all", sha_pinning_required: true },
  [PATHS.codeScanning]: {
    state: "not-configured",
    languages: ["actions", "javascript", "javascript-typescript", "typescript"],
    query_suite: "default",
  },
  [PATHS.analyses]: analysis(daysAgo(1)),
  [PATHS.repository]: {
    private: false,
    default_branch: "master",
    security_and_analysis: {
      secret_scanning: { status: "enabled" },
      secret_scanning_push_protection: { status: "enabled" },
    },
  },
  [PATHS.reporting]: { enabled: true },
  [PATHS.immutable]: { enabled: true, enforced_by_owner: false },
  [PATHS.alerts]: "", // 204: no body
  [PATHS.fixes]: { enabled: true, paused: false },
});

/** The error `gh api` raises: only the stderr status line counts, as in production-settings.test.ts. */
function ghFailure(status: number, message: string): Error {
  return Object.assign(new Error(`Command failed: gh api x\ngh: ${message} (HTTP ${status})\n`), {
    stderr: `gh: ${message} (HTTP ${status})\n`,
    stdout: JSON.stringify({ message, status: String(status) }),
  });
}

function fakeGh(overrides: Record<string, unknown> = {}) {
  const answers = { ...goodAnswers(), ...overrides };
  const calls: string[][] = [];
  const gh = (args: readonly string[]): string => {
    calls.push([...args]);
    const answer = answers[args[1] ?? ""];
    if (answer === undefined) throw ghFailure(404, "Not Found");
    if (answer instanceof Error) throw answer;
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
  return { gh, calls };
}

function lineFor(lines: string[], name: string): string {
  const found = lines.find((line) => line.includes(` ${name}:`));
  if (found === undefined) throw new Error(`No line for ${name} in\n${lines.join("\n")}`);
  return found;
}

test("METRO-48 the manifest holds the values the owner turns on", () => {
  expect(EXPECTED_SETTINGS).toEqual({
    shaPinningRequired: true,
    codeScanning: {
      state: "not-configured",
      analysis: { tool: "CodeQL", maxAgeDays: 8 },
    },
    secretScanning: true,
    secretScanningPushProtection: true,
    privateVulnerabilityReporting: true,
    immutableReleases: true,
    reported: {
      dependabotSecurityUpdates: { enforce: false },
      vulnerabilityAlerts: { enforce: true },
    },
  });
});

test("METRO-48 matching settings pass with PASS lines and make only read-only gh api calls", () => {
  const { gh, calls } = fakeGh();
  const result = checkGithubSettings(REPO, gh);
  expect(result.ok).toBe(true);
  expect(result.lines.filter((line) => line.startsWith("FAIL "))).toEqual([]);
  expect(result.lines.filter((line) => line.startsWith("PASS "))).toHaveLength(8);
  expect(result.lines.filter((line) => line.startsWith("INFO "))).toHaveLength(1);
  expect(new Set(calls.map((call) => call[1]))).toEqual(new Set(Object.values(PATHS)));
  for (const call of calls) {
    expect(call).toHaveLength(2);
    expect(call[0]).toBe("api");
  }
});

test("METRO-48 drift in each enforced item fails that item only", () => {
  const drifts: [string, string, unknown][] = [
    [
      "actions sha pinning",
      PATHS.actions,
      { enabled: true, allowed_actions: "all", sha_pinning_required: false },
    ],
    [
      "code scanning default setup",
      PATHS.codeScanning,
      { state: "configured", languages: ["actions", "javascript-typescript"] },
    ],
    ["vulnerability alerts", PATHS.alerts, ghFailure(404, "Vulnerability alerts are disabled.")],
    [
      "secret scanning",
      PATHS.repository,
      {
        default_branch: "master",
        security_and_analysis: {
          secret_scanning: { status: "disabled" },
          secret_scanning_push_protection: { status: "enabled" },
        },
      },
    ],
    [
      "secret scanning push protection",
      PATHS.repository,
      {
        default_branch: "master",
        security_and_analysis: {
          secret_scanning: { status: "enabled" },
          secret_scanning_push_protection: { status: "disabled" },
        },
      },
    ],
    ["private vulnerability reporting", PATHS.reporting, { enabled: false }],
    ["immutable releases", PATHS.immutable, { enabled: false, enforced_by_owner: false }],
  ];
  for (const [name, path, answer] of drifts) {
    const result = checkGithubSettings(REPO, fakeGh({ [path]: answer }).gh);
    expect(result.ok).toBe(false);
    expect(lineFor(result.lines, name)).toStartWith("FAIL ");
    expect(result.lines.filter((line) => line.startsWith("FAIL "))).toHaveLength(1);
  }
});

test("METRO-175 code scanning default setup must stay off: advanced setup in codeql.yml owns scanning", () => {
  const detected = ["actions", "javascript", "javascript-typescript", "typescript"];
  const off = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.codeScanning]: { state: "not-configured", languages: detected } }).gh,
  );
  expect(lineFor(off.lines, "code scanning default setup")).toStartWith("PASS ");
  expect(off.ok).toBe(true);
  const on = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.codeScanning]: { state: "configured", languages: detected } }).gh,
  );
  expect(lineFor(on.lines, "code scanning default setup")).toStartWith("FAIL ");
  expect(lineFor(on.lines, "code scanning default setup")).toContain("state=configured");
  expect(on.ok).toBe(false);
  const malformed = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.codeScanning]: { languages: "actions" } }).gh,
  );
  expect(malformed.ok).toBe(false);
});

test("METRO-184 a CodeQL analysis newer than the age limit on the branch passes", () => {
  const { gh, calls } = fakeGh({ [PATHS.analyses]: analysis(daysAgo(7.9)) });
  const result = checkGithubSettings(REPO, gh, EXPECTED_SETTINGS, NOW);
  const line = lineFor(result.lines, "code scanning analysis");
  expect(line).toStartWith("PASS ");
  expect(line).toContain("refs/heads/feature/metro-rebuild");
  expect(line).toContain("limit 8 days");
  expect(result.ok).toBe(true);
  expect(calls.map((call) => call[1])).toContain(PATHS.analyses);
  expect(calls.every((call) => call.length === 2 && call[0] === "api")).toBe(true);
});

/** The repository answer with a chosen default branch. */
const repository = (defaultBranch: unknown): unknown => ({
  private: false,
  default_branch: defaultBranch,
  security_and_analysis: {
    secret_scanning: { status: "enabled" },
    secret_scanning_push_protection: { status: "enabled" },
  },
});

test("METRO-184 the analysis branch follows default_branch: master checks the integration branch, main checks main", () => {
  const mainPath =
    "repos/o/r/code-scanning/analyses?tool_name=CodeQL&ref=refs/heads/main&per_page=1";
  // Only the main path answers: a check that still read the integration branch would hit the fake's 404.
  const onMain = fakeGh({
    [PATHS.repository]: repository("main"),
    [PATHS.analyses]: undefined,
    [mainPath]: analysis(daysAgo(1)),
  });
  const main = checkGithubSettings(REPO, onMain.gh, EXPECTED_SETTINGS, NOW);
  expect(lineFor(main.lines, "code scanning analysis")).toStartWith("PASS ");
  expect(lineFor(main.lines, "code scanning analysis")).toContain("refs/heads/main ");
  expect(onMain.calls.map((call) => call[1])).toContain(mainPath);
  expect(onMain.calls.map((call) => call[1])).not.toContain(PATHS.analyses);
  const legacy = fakeGh({ [PATHS.repository]: repository("master"), [mainPath]: undefined });
  const master = checkGithubSettings(REPO, legacy.gh, EXPECTED_SETTINGS, NOW);
  expect(lineFor(master.lines, "code scanning analysis")).toContain(
    "refs/heads/feature/metro-rebuild ",
  );
  expect(legacy.calls.map((call) => call[1])).not.toContain(mainPath);
});

test("METRO-184 an unreadable repository or a missing default_branch fails the analysis item", () => {
  for (const answer of [ghFailure(404, "Not Found"), { private: false }]) {
    const result = checkGithubSettings(
      REPO,
      fakeGh({ [PATHS.repository]: answer }).gh,
      EXPECTED_SETTINGS,
      NOW,
    );
    const line = lineFor(result.lines, "code scanning analysis");
    expect(line).toStartWith("FAIL ");
    expect(line).toContain("default_branch");
  }
});

test("METRO-184 a default_branch that is not a plain branch name fails before any analyses call", () => {
  for (const unsafe of [42, null, "", "../x", "a b", "a&per_page=100"]) {
    const { gh, calls } = fakeGh({ [PATHS.repository]: repository(unsafe) });
    const result = checkGithubSettings(REPO, gh, EXPECTED_SETTINGS, NOW);
    const line = lineFor(result.lines, "code scanning analysis");
    expect(line).toStartWith("FAIL ");
    expect(line).toContain("not reported as a plain branch name");
    expect(calls.some((call) => call[1]?.includes("code-scanning/analyses"))).toBe(false);
  }
});

test("METRO-184 no CodeQL analysis on the branch fails: default setup off alone proves nothing", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.analyses]: [] }).gh,
    EXPECTED_SETTINGS,
    NOW,
  );
  const line = lineFor(result.lines, "code scanning analysis");
  expect(line).toStartWith("FAIL ");
  expect(line).toContain("no CodeQL analysis");
  expect(line).toContain("refs/heads/feature/metro-rebuild");
  expect(lineFor(result.lines, "code scanning default setup")).toStartWith("PASS ");
  expect(result.lines.filter((l) => l.startsWith("FAIL "))).toHaveLength(1);
  expect(result.ok).toBe(false);
});

test("METRO-184 a CodeQL analysis older than the age limit fails", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.analyses]: analysis(daysAgo(8.1)) }).gh,
    EXPECTED_SETTINGS,
    NOW,
  );
  const line = lineFor(result.lines, "code scanning analysis");
  expect(line).toStartWith("FAIL ");
  expect(line).toContain("limit 8 days");
  expect(result.ok).toBe(false);
});

test("METRO-184 a created_at in the future beyond 5 minutes of clock skew fails", () => {
  const ahead = (minutes: number): string =>
    new Date(NOW.getTime() + minutes * 60 * 1000).toISOString();
  const skewed = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.analyses]: analysis(ahead(4)) }).gh,
    EXPECTED_SETTINGS,
    NOW,
  );
  expect(lineFor(skewed.lines, "code scanning analysis")).toStartWith("PASS ");
  const future = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.analyses]: analysis(ahead(6)) }).gh,
    EXPECTED_SETTINGS,
    NOW,
  );
  const line = lineFor(future.lines, "code scanning analysis");
  expect(line).toStartWith("FAIL ");
  expect(line).toContain("in the future");
  expect(future.ok).toBe(false);
});

test("METRO-184 an analysis answer that is not a list with a usable created_at fails", () => {
  for (const answer of [{ message: "x" }, [{ ref: "r" }], [{ created_at: "yesterday" }], [null]]) {
    const result = checkGithubSettings(
      REPO,
      fakeGh({ [PATHS.analyses]: answer }).gh,
      EXPECTED_SETTINGS,
      NOW,
    );
    expect(lineFor(result.lines, "code scanning analysis")).toStartWith("FAIL ");
    expect(result.ok).toBe(false);
  }
});

test("METRO-48 an unreadable endpoint is a FAIL with the exact gh status line, never a PASS", () => {
  const cases: [string, string, number, string][] = [
    ["actions sha pinning", PATHS.actions, 403, "Resource not accessible by integration"],
    ["code scanning default setup", PATHS.codeScanning, 403, "Advanced Security must be enabled"],
    ["code scanning default setup", PATHS.codeScanning, 404, "Not Found"],
    ["code scanning analysis", PATHS.analyses, 403, "Advanced Security must be enabled"],
    ["code scanning analysis", PATHS.analyses, 401, "Requires authentication"],
    ["private vulnerability reporting", PATHS.reporting, 422, "Validation Failed"],
    ["immutable releases", PATHS.immutable, 404, "Not Found"],
    ["immutable releases", PATHS.immutable, 403, "Must have admin rights to Repository."],
  ];
  for (const [name, path, status, message] of cases) {
    const result = checkGithubSettings(REPO, fakeGh({ [path]: ghFailure(status, message) }).gh);
    expect(result.ok).toBe(false);
    const line = lineFor(result.lines, name);
    expect(line).toStartWith("FAIL ");
    expect(line).toContain(`gh: ${message} (HTTP ${status})`);
    expect(line).toContain(path);
  }
});

test("METRO-48 an unreadable repository fails both secret scanning items", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.repository]: ghFailure(404, "Not Found") }).gh,
  );
  expect(lineFor(result.lines, "secret scanning")).toContain("gh: Not Found (HTTP 404)");
  expect(lineFor(result.lines, "secret scanning push protection")).toContain(
    "gh: Not Found (HTTP 404)",
  );
  expect(result.ok).toBe(false);
});

test("METRO-48 a repository answer without security_and_analysis (no admin) fails, never passes", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.repository]: { private: false, full_name: "o/r", default_branch: "master" } })
      .gh,
  );
  expect(result.ok).toBe(false);
  expect(lineFor(result.lines, "secret scanning")).toContain("not reported");
  expect(lineFor(result.lines, "secret scanning push protection")).toContain("not reported");
});

test("METRO-48 a failure with no status line is reported with its first line", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.immutable]: new Error("spawn gh ENOENT") }).gh,
  );
  expect(lineFor(result.lines, "immutable releases")).toContain("spawn gh ENOENT");
  expect(result.ok).toBe(false);
});

test("METRO-48 a non-JSON answer fails the item", () => {
  const result = checkGithubSettings(REPO, fakeGh({ [PATHS.reporting]: "<html>" }).gh);
  expect(lineFor(result.lines, "private vulnerability reporting")).toStartWith("FAIL ");
  expect(result.ok).toBe(false);
});

test("METRO-175 security updates are reported, vulnerability alerts are enforced", () => {
  const off = fakeGh({
    [PATHS.fixes]: { enabled: false, paused: false },
    [PATHS.alerts]: ghFailure(404, "Vulnerability alerts are disabled."),
  });
  const result = checkGithubSettings(REPO, off.gh);
  expect(result.ok).toBe(false);
  expect(lineFor(result.lines, "dependabot security updates")).toStartWith("INFO ");
  expect(lineFor(result.lines, "dependabot security updates")).toContain("enabled=false");
  expect(lineFor(result.lines, "vulnerability alerts")).toStartWith("FAIL ");
  expect(lineFor(result.lines, "vulnerability alerts")).toContain("disabled");
  expect(result.lines.filter((line) => line.startsWith("FAIL "))).toHaveLength(1);
});

test("METRO-175 an unreadable reported item is shown with the gh status line; unreadable alerts fail", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({
      [PATHS.fixes]: ghFailure(403, "Forbidden"),
      [PATHS.alerts]: ghFailure(404, "Not Found"),
    }).gh,
  );
  expect(result.ok).toBe(false);
  expect(lineFor(result.lines, "dependabot security updates")).toStartWith("INFO ");
  expect(lineFor(result.lines, "dependabot security updates")).toContain(
    "gh: Forbidden (HTTP 403)",
  );
  expect(lineFor(result.lines, "vulnerability alerts")).toStartWith("FAIL ");
  expect(lineFor(result.lines, "vulnerability alerts")).toContain("gh: Not Found (HTTP 404)");
});

test("METRO-48 when the manifest enforces the reported items they PASS or FAIL", () => {
  const manifest: SettingsManifest = {
    ...EXPECTED_SETTINGS,
    reported: {
      dependabotSecurityUpdates: { enforce: true },
      vulnerabilityAlerts: { enforce: true },
    },
  };
  const good = checkGithubSettings(REPO, fakeGh().gh, manifest);
  expect(good.ok).toBe(true);
  expect(lineFor(good.lines, "dependabot security updates")).toStartWith("PASS ");
  expect(lineFor(good.lines, "vulnerability alerts")).toStartWith("PASS ");
  const bad = checkGithubSettings(
    REPO,
    fakeGh({
      [PATHS.fixes]: { enabled: false, paused: false },
      [PATHS.alerts]: ghFailure(404, "Vulnerability alerts are disabled."),
    }).gh,
    manifest,
  );
  expect(bad.ok).toBe(false);
  expect(lineFor(bad.lines, "dependabot security updates")).toStartWith("FAIL ");
  expect(lineFor(bad.lines, "vulnerability alerts")).toStartWith("FAIL ");
  const unreadable = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.alerts]: ghFailure(404, "Not Found") }).gh,
    manifest,
  );
  expect(lineFor(unreadable.lines, "vulnerability alerts")).toStartWith("FAIL ");
});

test("METRO-48 a paused Dependabot security updates setting is not reported as enabled", () => {
  const result = checkGithubSettings(
    REPO,
    fakeGh({ [PATHS.fixes]: { enabled: true, paused: true } }).gh,
  );
  expect(lineFor(result.lines, "dependabot security updates")).toContain("paused=true");
});

test("METRO-48 the CLI prints the lines on success and rejects with all lines on drift", async () => {
  const output = await runGithubSettingsCli(["check", REPO], fakeGh().gh);
  expect(output.split("\n").filter((line) => line.startsWith("PASS "))).toHaveLength(8);
  await expectRejection(
    runGithubSettingsCli(
      ["check", REPO],
      fakeGh({ [PATHS.immutable]: { enabled: false, enforced_by_owner: false } }).gh,
    ),
    "FAIL immutable releases",
  );
});

test("METRO-92 the process entry prints the lines on success and reports drift on stderr with a failing exit code", async () => {
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await githubSettingsMain(["check", REPO], fakeGh().gh);
    expect(process.exitCode).toBe(0);
    expect(String(log.mock.calls[0]?.[0])).toContain("PASS immutable releases");
    expect(error).not.toHaveBeenCalled();
    await githubSettingsMain(
      ["check", REPO],
      fakeGh({ [PATHS.immutable]: { enabled: false, enforced_by_owner: false } }).gh,
    );
    expect(process.exitCode).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("FAIL immutable releases");
    await githubSettingsMain(["nope"]);
    expect(String(error.mock.calls[1]?.[0])).toContain('Unknown command "nope"');
  } finally {
    log.mockRestore();
    error.mockRestore();
    process.exitCode = previous ?? 0;
  }
});

test("METRO-48 the CLI rejects bad usage before any gh call", async () => {
  const { gh, calls } = fakeGh();
  await expectRejection(runGithubSettingsCli(["check"], gh), "usage");
  await expectRejection(runGithubSettingsCli(["check", "bad repo; x"], gh), "owner/repo");
  await expectRejection(runGithubSettingsCli(["apply", REPO], gh), "Unknown command");
  await expectRejection(runGithubSettingsCli([], gh), "Unknown command");
  expect(calls).toEqual([]);
});
