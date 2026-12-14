import { isRecord } from "../lib/guards.ts";
import { ghFailure, runGh, type GhRunner } from "./production.ts";

/**
 * Read-only comparison of the live GitHub security settings with a committed manifest (METRO-48,
 * docs/runbooks/github-settings.md). Only `gh api <path>` GET calls are made: the arguments are fixed, there is
 * no `-X`, no `--method` and no field flag. Rulesets and the default branch are covered elsewhere
 * (`cutover:preflight`, `production.ts check-settings`) and are deliberately not repeated here.
 *
 * An unreadable setting (403, 404, 422, any other failure) is a FAIL that quotes the `gh: ... (HTTP n)` status
 * line, never a PASS: the script cannot tell "off" from "not allowed to look" for those, so it does not guess.
 */

export interface SettingsManifest {
  /** `GET /repos/{r}/actions/permissions` `sha_pinning_required` */
  shaPinningRequired: boolean;
  /**
   * `GET /repos/{r}/code-scanning/default-setup` `state`. Advanced setup (`.github/workflows/codeql.yml`, METRO-175)
   * owns code scanning, so default setup must stay off: both at once is a conflict. `analysis` is the proof that it
   * works (METRO-184): the newest `tool` analysis (`GET /repos/{r}/code-scanning/analyses`) on the default branch must be
   * at most `maxAgeDays` old. While the default branch is still the legacy `master` the integration branch is read.
   */
  codeScanning: {
    state: "not-configured";
    analysis: { tool: string; maxAgeDays: number };
  };
  /** `security_and_analysis.secret_scanning` of `GET /repos/{r}` is `enabled` */
  secretScanning: boolean;
  /** `security_and_analysis.secret_scanning_push_protection` of `GET /repos/{r}` is `enabled` */
  secretScanningPushProtection: boolean;
  /** `GET /repos/{r}/private-vulnerability-reporting` */
  privateVulnerabilityReporting: boolean;
  /** `GET /repos/{r}/immutable-releases` */
  immutableReleases: boolean;
  /** Printed as INFO unless `enforce` is true, then PASS or FAIL like the rest. */
  reported: {
    dependabotSecurityUpdates: { enforce: boolean };
    vulnerabilityAlerts: { enforce: boolean };
  };
}

/** What the owner turns on (METRO-48). Dependabot security updates stay reported until the owner decides to enforce them. */
export const EXPECTED_SETTINGS: SettingsManifest = {
  shaPinningRequired: true,
  // 8 days covers the weekly schedule plus a day of slack.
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
};

type Read =
  | { ok: true; body: unknown; empty: boolean }
  | { ok: false; line: string; status?: number; message?: string };

type Lines = string[];

function read(gh: GhRunner, path: string): Read {
  let text: string;
  try {
    text = gh(["api", path]);
  } catch (error) {
    const failure = ghFailure(error);
    return { ok: false, ...failure };
  }
  if (text.trim() === "") return { ok: true, body: undefined, empty: true };
  try {
    return { ok: true, body: JSON.parse(text), empty: false };
  } catch {
    return {
      ok: false,
      line: `the answer is not JSON (${text.slice(0, 60).split("\n")[0] ?? ""})`,
    };
  }
}

function unreadable(path: string, result: Extract<Read, { ok: false }>): string {
  return `read ${path} failed: ${result.line}`;
}

function verdict(ok: boolean, name: string, detail: string): string {
  return `${ok ? "PASS" : "FAIL"} ${name}: ${detail}`;
}

function field(body: unknown, key: string): unknown {
  return isRecord(body) ? body[key] : undefined;
}

function statusOf(body: unknown, key: string): unknown {
  return field(field(field(body, "security_and_analysis"), key), "status");
}

function checkFlag(
  lines: Lines,
  gh: GhRunner,
  options: { name: string; path: string; key: string; expected: boolean; hint: string },
): void {
  const { name, path, key, expected, hint } = options;
  const result = read(gh, path);
  if (!result.ok) {
    lines.push(verdict(false, name, unreadable(path, result)));
    return;
  }
  const value = field(result.body, key);
  lines.push(
    verdict(
      typeof value === "boolean" && value === expected,
      name,
      `${key}=${String(value)} (expected ${String(expected)}; ${hint})`,
    ),
  );
}

function checkCodeScanning(
  lines: Lines,
  gh: GhRunner,
  base: string,
  manifest: SettingsManifest,
): void {
  const name = "code scanning default setup";
  const path = `${base}/code-scanning/default-setup`;
  const result = read(gh, path);
  if (!result.ok) {
    lines.push(verdict(false, name, unreadable(path, result)));
    return;
  }
  const state = field(result.body, "state");
  lines.push(
    verdict(
      state === manifest.codeScanning.state,
      name,
      `state=${String(state)} (expected ${manifest.codeScanning.state}: advanced setup in codeql.yml owns scanning)`,
    ),
  );
}

/** CodeQL follows `default_branch`; while it is still `master` (until the default-branch switch, cutover runbook section 3) the integration branch is checked instead. */
const LEGACY_DEFAULT_BRANCH = "master";
const INTEGRATION_BRANCH = "feature/metro-rebuild";

/** A `created_at` this far ahead of the local clock is clock skew; beyond it the answer cannot be trusted. */
const MAX_CLOCK_SKEW_DAYS = 5 / (24 * 60);

/** METRO-184: default setup being off passes even when nothing scans, so require a fresh analysis on the branch. */
function checkCodeScanningAnalysis(
  lines: Lines,
  gh: GhRunner,
  base: string,
  repository: Read,
  manifest: SettingsManifest,
  now: Date,
): void {
  const name = "code scanning analysis";
  const { tool, maxAgeDays } = manifest.codeScanning.analysis;
  if (!repository.ok) {
    lines.push(verdict(false, name, `default_branch is unknown: ${unreadable(base, repository)}`));
    return;
  }
  const defaultBranch = field(repository.body, "default_branch");
  if (
    typeof defaultBranch !== "string" ||
    !/^[A-Za-z0-9._/-]+$/u.test(defaultBranch) ||
    defaultBranch.includes("..")
  ) {
    lines.push(
      verdict(false, name, `default_branch is not reported as a plain branch name by ${base}`),
    );
    return;
  }
  const branch = defaultBranch === LEGACY_DEFAULT_BRANCH ? INTEGRATION_BRANCH : defaultBranch;
  const ref = `refs/heads/${branch}`;
  const path = `${base}/code-scanning/analyses?tool_name=${tool}&ref=${ref}&per_page=1`;
  const result = read(gh, path);
  if (!result.ok) {
    lines.push(verdict(false, name, unreadable(path, result)));
    return;
  }
  // The newest analysis comes first (sort=created, direction=desc by default).
  if (!Array.isArray(result.body)) {
    lines.push(verdict(false, name, `the answer from ${path} is not a list`));
    return;
  }
  if (result.body.length === 0) {
    lines.push(
      verdict(
        false,
        name,
        `no ${tool} analysis on ${ref} (default setup off does not prove scanning runs; check the ${tool} workflow)`,
      ),
    );
    return;
  }
  const createdAt = field(result.body[0], "created_at");
  const created = typeof createdAt === "string" ? Date.parse(createdAt) : Number.NaN;
  if (Number.isNaN(created)) {
    lines.push(
      verdict(false, name, `the newest ${tool} analysis on ${ref} has no usable created_at`),
    );
    return;
  }
  const ageDays = (now.getTime() - created) / (24 * 60 * 60 * 1000);
  if (ageDays < -MAX_CLOCK_SKEW_DAYS) {
    lines.push(
      verdict(
        false,
        name,
        `the newest ${tool} analysis on ${ref} is in the future (created_at=${String(createdAt)})`,
      ),
    );
    return;
  }
  lines.push(
    verdict(
      ageDays <= maxAgeDays,
      name,
      `newest ${tool} analysis on ${ref} is ${ageDays.toFixed(1)} days old, created_at=${String(createdAt)} (limit ${String(maxAgeDays)} days)`,
    ),
  );
}

function checkSecretScanning(
  lines: Lines,
  repository: Read,
  base: string,
  manifest: SettingsManifest,
): void {
  const items: [string, string, boolean][] = [
    ["secret scanning", "secret_scanning", manifest.secretScanning],
    [
      "secret scanning push protection",
      "secret_scanning_push_protection",
      manifest.secretScanningPushProtection,
    ],
  ];
  for (const [name, key, expected] of items) {
    if (!repository.ok) {
      lines.push(verdict(false, name, unreadable(base, repository)));
      continue;
    }
    const status = statusOf(repository.body, key);
    if (typeof status !== "string") {
      lines.push(
        verdict(
          false,
          name,
          `${key} is not reported by the repository answer (security_and_analysis is shown only to administrators)`,
        ),
      );
      continue;
    }
    const wanted = expected ? "enabled" : "disabled";
    lines.push(verdict(status === wanted, name, `${key}=${status} (expected ${wanted})`));
  }
}

/** A reported item: INFO unless the manifest enforces it. State is "on", "off" or an unreadable explanation. */
function reportItem(
  lines: Lines,
  name: string,
  enforce: boolean,
  state: { kind: "on" | "off"; detail: string } | { kind: "unreadable"; detail: string },
): void {
  if (enforce) {
    lines.push(verdict(state.kind === "on", name, `${state.detail} (enforced by the manifest)`));
    return;
  }
  const suffix = state.kind === "unreadable" ? "unreadable" : state.kind;
  lines.push(`INFO ${name}: ${suffix}, ${state.detail} (reported, not enforced)`);
}

function checkDependabot(
  lines: Lines,
  gh: GhRunner,
  base: string,
  manifest: SettingsManifest,
): void {
  const fixesPath = `${base}/automated-security-fixes`;
  const fixes = read(gh, fixesPath);
  const enforceFixes = manifest.reported.dependabotSecurityUpdates.enforce;
  if (!fixes.ok) {
    reportItem(lines, "dependabot security updates", enforceFixes, {
      kind: "unreadable",
      detail: unreadable(fixesPath, fixes),
    });
  } else {
    const enabled = field(fixes.body, "enabled");
    const paused = field(fixes.body, "paused");
    reportItem(lines, "dependabot security updates", enforceFixes, {
      kind: enabled === true && paused !== true ? "on" : "off",
      detail: `enabled=${String(enabled)}, paused=${String(paused)}`,
    });
  }
  const alertsPath = `${base}/vulnerability-alerts`;
  const alerts = read(gh, alertsPath);
  const enforceAlerts = manifest.reported.vulnerabilityAlerts.enforce;
  if (alerts.ok) {
    // 204 with no body means enabled.
    reportItem(lines, "vulnerability alerts", enforceAlerts, {
      kind: alerts.empty ? "on" : "off",
      detail: alerts.empty ? "enabled (HTTP 204)" : "unexpected answer body",
    });
  } else if (alerts.status === 404 && alerts.message === "Vulnerability alerts are disabled.") {
    reportItem(lines, "vulnerability alerts", enforceAlerts, { kind: "off", detail: alerts.line });
  } else {
    reportItem(lines, "vulnerability alerts", enforceAlerts, {
      kind: "unreadable",
      detail: unreadable(alertsPath, alerts),
    });
  }
}

/** Read-only: eight `gh api` GET calls. Never throws for a failed read; the failed read is a FAIL line. */
export function checkGithubSettings(
  repo: string,
  gh: GhRunner,
  manifest: SettingsManifest = EXPECTED_SETTINGS,
  now: Date = new Date(),
): { ok: boolean; lines: string[] } {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(repo))
    throw new Error(`Expected owner/repo, got ${JSON.stringify(repo)}`);
  const base = `repos/${repo}`;
  const repoRead = read(gh, base);
  const lines: Lines = [];
  checkFlag(lines, gh, {
    name: "actions sha pinning",
    path: `${base}/actions/permissions`,
    key: "sha_pinning_required",
    expected: manifest.shaPinningRequired,
    hint: "actions must be pinned to a full commit SHA",
  });
  checkCodeScanning(lines, gh, base, manifest);
  checkCodeScanningAnalysis(lines, gh, base, repoRead, manifest, now);
  checkSecretScanning(lines, repoRead, base, manifest);
  checkFlag(lines, gh, {
    name: "private vulnerability reporting",
    path: `${base}/private-vulnerability-reporting`,
    key: "enabled",
    expected: manifest.privateVulnerabilityReporting,
    hint: "reporters can open private advisories",
  });
  checkFlag(lines, gh, {
    name: "immutable releases",
    path: `${base}/immutable-releases`,
    key: "enabled",
    expected: manifest.immutableReleases,
    hint: "a published release locks its tag and assets",
  });
  checkDependabot(lines, gh, base, manifest);
  return { ok: lines.every((line) => !line.startsWith("FAIL ")), lines };
}

export async function runGithubSettingsCli(
  args: readonly string[],
  gh: GhRunner = runGh,
): Promise<string> {
  const [command, repo] = args;
  if (command !== "check")
    throw new Error(`Unknown command "${command ?? ""}"; use: check <owner/repo>`);
  if (repo === undefined) throw new Error("usage: check <owner/repo>");
  const result = checkGithubSettings(repo, gh);
  if (!result.ok) throw new Error(result.lines.join("\n"));
  return result.lines.join("\n");
}

/** Process entry: prints the lines (stdout on a pass, stderr on drift) and fails the process on drift. */
export async function githubSettingsMain(
  args: readonly string[],
  gh: GhRunner = runGh,
): Promise<void> {
  try {
    console.log(await runGithubSettingsCli(args, gh));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (import.meta.main) await githubSettingsMain(process.argv.slice(2));
