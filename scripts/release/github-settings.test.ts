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
const ahead = (minutes: number): string =>
  new Date(NOW.getTime() + minutes * 60 * 1000).toISOString();
/** The newest CodeQL analysis on the ref, as `per_page=1` returns it (an array of one). */
const analysis = (createdAt: string): unknown[] => [
  { ref: "refs/heads/feature/metro-rebuild", tool: { name: "CodeQL" }, created_at: createdAt },
];

/** The repository answer with a chosen default branch and secret scanning statuses. */
const repository = (defaultBranch: unknown, scanning = "enabled", push = "enabled"): unknown => ({
  private: false,
  default_branch: defaultBranch,
  security_and_analysis: {
    secret_scanning: { status: scanning },
    secret_scanning_push_protection: { status: push },
  },
});

const goodAnswers = (): Record<string, unknown> => ({
  [PATHS.actions]: { enabled: true, allowed_actions: "all", sha_pinning_required: true },
  [PATHS.codeScanning]: {
    state: "not-configured",
    languages: ["actions", "javascript", "javascript-typescript", "typescript"],
    query_suite: "default",
  },
  [PATHS.analyses]: analysis(daysAgo(1)),
  [PATHS.repository]: repository("master"),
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

/** The line for `name` after replacing the given answers. */
function checked(overrides: Record<string, unknown>, manifest = EXPECTED_SETTINGS) {
  return checkGithubSettings(REPO, fakeGh(overrides).gh, manifest, NOW);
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
  expect(result.lines.filter((line) => line.startsWith("PASS "))).toHaveLength(8);
  expect(lineFor(result.lines, "dependabot security updates")).toStartWith("INFO ");
  expect(new Set(calls.map((call) => call[1]))).toEqual(new Set(Object.values(PATHS)));
  expect(calls.every((call) => call.length === 2 && call[0] === "api")).toBe(true);
});

test("METRO-48 METRO-175 drift in each enforced item fails that item only", () => {
  const drifts: [string, string, unknown][] = [
    [
      "actions sha pinning",
      PATHS.actions,
      { enabled: true, allowed_actions: "all", sha_pinning_required: false },
    ],
    // Advanced setup in codeql.yml owns scanning: default setup must stay off.
    ["code scanning default setup", PATHS.codeScanning, { state: "configured" }],
    ["vulnerability alerts", PATHS.alerts, ghFailure(404, "Vulnerability alerts are disabled.")],
    ["secret scanning", PATHS.repository, repository("master", "disabled")],
    [
      "secret scanning push protection",
      PATHS.repository,
      repository("master", "enabled", "disabled"),
    ],
    ["private vulnerability reporting", PATHS.reporting, { enabled: false }],
    ["immutable releases", PATHS.immutable, { enabled: false, enforced_by_owner: false }],
  ];
  for (const [name, path, answer] of drifts) {
    const result = checked({ [path]: answer });
    expect(result.ok).toBe(false);
    expect(lineFor(result.lines, name)).toStartWith("FAIL ");
    expect(result.lines.filter((line) => line.startsWith("FAIL "))).toHaveLength(1);
  }
});

test("METRO-48 an unreadable or unusable answer is a FAIL quoting gh's status line, never a PASS", () => {
  const cases: [string, string, unknown, string][] = [
    [
      "actions sha pinning",
      PATHS.actions,
      ghFailure(403, "Resource not accessible by integration"),
      "gh: Resource not accessible by integration (HTTP 403)",
    ],
    [
      "code scanning default setup",
      PATHS.codeScanning,
      ghFailure(403, "Advanced Security must be enabled"),
      "gh: Advanced Security must be enabled (HTTP 403)",
    ],
    [
      "code scanning analysis",
      PATHS.analyses,
      ghFailure(401, "Requires authentication"),
      "gh: Requires authentication (HTTP 401)",
    ],
    [
      "immutable releases",
      PATHS.immutable,
      ghFailure(404, "Not Found"),
      "gh: Not Found (HTTP 404)",
    ],
    ["immutable releases", PATHS.immutable, new Error("spawn gh ENOENT"), "spawn gh ENOENT"],
    ["private vulnerability reporting", PATHS.reporting, "<html>", "not JSON"],
    ["secret scanning", PATHS.repository, ghFailure(404, "Not Found"), "gh: Not Found (HTTP 404)"],
    [
      "secret scanning push protection",
      PATHS.repository,
      { private: false, default_branch: "master" },
      "not reported",
    ],
  ];
  for (const [name, path, answer, detail] of cases) {
    const result = checked({ [path]: answer });
    expect(result.ok).toBe(false);
    const line = lineFor(result.lines, name);
    expect(line).toStartWith("FAIL ");
    expect(line).toContain(detail);
  }
});

test("METRO-184 a fresh CodeQL analysis on the branch passes; the branch follows default_branch", () => {
  const fresh = checked({ [PATHS.analyses]: analysis(daysAgo(7.9)) });
  expect(lineFor(fresh.lines, "code scanning analysis")).toStartWith("PASS ");
  expect(lineFor(fresh.lines, "code scanning analysis")).toContain(
    "refs/heads/feature/metro-rebuild ",
  );
  const mainPath =
    "repos/o/r/code-scanning/analyses?tool_name=CodeQL&ref=refs/heads/main&per_page=1";
  // Only the main path answers: a check that still read the integration branch would hit the fake's 404.
  const main = checked({
    [PATHS.repository]: repository("main"),
    [PATHS.analyses]: undefined,
    [mainPath]: analysis(daysAgo(1)),
  });
  expect(lineFor(main.lines, "code scanning analysis")).toStartWith("PASS ");
  expect(lineFor(main.lines, "code scanning analysis")).toContain("refs/heads/main ");
});

test("METRO-184 a missing, stale, future or malformed CodeQL analysis fails: default setup off alone proves nothing", () => {
  expect(
    lineFor(checked({ [PATHS.analyses]: analysis(ahead(4)) }).lines, "code scanning analysis"),
  ).toStartWith("PASS ");
  const cases: [unknown, string][] = [
    [[], "no CodeQL analysis"],
    [analysis(daysAgo(8.1)), "limit 8 days"],
    [analysis(ahead(6)), "in the future"],
    [{ message: "x" }, "not a list"],
    [[{ created_at: "yesterday" }], "no usable created_at"],
  ];
  for (const [answer, detail] of cases) {
    const result = checked({ [PATHS.analyses]: answer });
    const line = lineFor(result.lines, "code scanning analysis");
    expect(line).toStartWith("FAIL ");
    expect(line).toContain(detail);
    expect(result.ok).toBe(false);
  }
});

test("METRO-184 an unreadable or unsafe default_branch fails before any analyses call", () => {
  for (const answer of [
    ghFailure(404, "Not Found"),
    repository(42),
    repository("../x"),
    repository("a&per_page=100"),
  ]) {
    const { gh, calls } = fakeGh({ [PATHS.repository]: answer });
    const line = lineFor(
      checkGithubSettings(REPO, gh, EXPECTED_SETTINGS, NOW).lines,
      "code scanning analysis",
    );
    expect(line).toStartWith("FAIL ");
    expect(line).toContain("default_branch");
    expect(calls.some((call) => call[1]?.includes("code-scanning/analyses"))).toBe(false);
  }
});

test("METRO-175 security updates are reported, vulnerability alerts are enforced", () => {
  const result = checked({
    [PATHS.fixes]: { enabled: true, paused: true },
    [PATHS.alerts]: ghFailure(403, "Forbidden"),
  });
  expect(result.ok).toBe(false);
  expect(lineFor(result.lines, "dependabot security updates")).toStartWith("INFO ");
  expect(lineFor(result.lines, "dependabot security updates")).toContain("paused=true");
  expect(lineFor(result.lines, "vulnerability alerts")).toStartWith("FAIL ");
  expect(lineFor(result.lines, "vulnerability alerts")).toContain("gh: Forbidden (HTTP 403)");
  const unreadableFixes = checked({ [PATHS.fixes]: ghFailure(403, "Forbidden") });
  expect(unreadableFixes.ok).toBe(true);
  expect(lineFor(unreadableFixes.lines, "dependabot security updates")).toContain("unreadable");
});

test("METRO-48 when the manifest enforces the reported items they PASS or FAIL", () => {
  const manifest: SettingsManifest = {
    ...EXPECTED_SETTINGS,
    reported: {
      dependabotSecurityUpdates: { enforce: true },
      vulnerabilityAlerts: { enforce: true },
    },
  };
  const good = checked({}, manifest);
  expect(good.ok).toBe(true);
  expect(lineFor(good.lines, "dependabot security updates")).toStartWith("PASS ");
  const bad = checked({ [PATHS.fixes]: { enabled: false, paused: false } }, manifest);
  expect(lineFor(bad.lines, "dependabot security updates")).toStartWith("FAIL ");
});

test("METRO-48 METRO-92 the CLI prints the lines on success, fails the process on drift and rejects bad usage before any gh call", async () => {
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await githubSettingsMain(["check", REPO], fakeGh().gh);
    expect(process.exitCode).toBe(0);
    expect(String(log.mock.calls[0]?.[0])).toContain("PASS immutable releases");
    await githubSettingsMain(
      ["check", REPO],
      fakeGh({ [PATHS.immutable]: { enabled: false, enforced_by_owner: false } }).gh,
    );
    expect(process.exitCode).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("FAIL immutable releases");
  } finally {
    log.mockRestore();
    error.mockRestore();
    process.exitCode = previous ?? 0;
  }
  const { gh, calls } = fakeGh();
  await expectRejection(runGithubSettingsCli(["check"], gh), "usage");
  await expectRejection(runGithubSettingsCli(["check", "bad repo; x"], gh), "owner/repo");
  await expectRejection(runGithubSettingsCli(["apply", REPO], gh), "Unknown command");
  expect(calls).toEqual([]);
});
