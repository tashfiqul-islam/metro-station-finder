import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";

/**
 * planning#299: fails when a live Google daily quota cap is above the value in `google-quota-caps.json`, the expected
 * table of ADR-0039 (docs/adr/0039-zero-cost-guardrails.md), or when a capped metric is missing from the live answer.
 * A cap below the expected value passes: lowering a cap needs no sign-off (ADR-0039, "Changing a cap").
 *
 * Live values come from `gcloud quotas info list --service=<service> --project=<project>`, which prints
 * `[{ quotaId, dimensionsInfos: [{ applicableLocations, details: { value } }] }]` with `value` an int64 string
 * (unlimited is 9223372036854775807). A `details` with no `value` is read as 0: the API omits a zero value
 * (Inferred, ADR-0039; seen for every 0 row on 2026-12-17). Run by `.github/workflows/google-quota-drift.yml`.
 */

export const CAPS_FILE = "scripts/release/google-quota-caps.json";

export interface Caps {
  project: string;
  /** Expected daily cap per quota id, per service. */
  services: Record<string, Record<string, number>>;
}

/** Parses the caps file, throwing on any shape other than a project and at least one non-empty service table. */
export function parseCaps(text: string): Caps {
  const doc: unknown = JSON.parse(text);
  if (!isRecord(doc) || typeof doc["project"] !== "string" || doc["project"] === "")
    throw badCaps("needs a non-empty project");
  const raw = doc["services"];
  if (!isRecord(raw) || Object.keys(raw).length === 0) throw badCaps("needs at least one service");
  const services: Caps["services"] = {};
  for (const [service, table] of Object.entries(raw)) {
    if (!isRecord(table) || Array.isArray(table) || Object.keys(table).length === 0)
      throw badCaps(`${service} needs at least one quota`);
    const caps: Record<string, number> = {};
    for (const [id, cap] of Object.entries(table)) {
      if (typeof cap !== "number" || !Number.isSafeInteger(cap) || cap < 0)
        throw badCaps(`${service} ${id} must be a whole number of at least 0`);
      caps[id] = cap;
    }
    services[service] = caps;
  }
  return { project: doc["project"], services };
}

function badCaps(why: string): Error {
  return new Error(`${CAPS_FILE}: ${why}`);
}

const WHOLE = /^\d+$/u;

/** What is wrong with one service's live answer against its expected caps; empty when every cap is at or below. */
export function quotaProblems(
  service: string,
  expected: Readonly<Record<string, number>>,
  live: unknown,
): string[] {
  if (!Array.isArray(live)) return [`${service}: the live answer is not a list`];
  const entries = (live as unknown[]).filter(isRecord);
  const found: string[] = [];
  for (const [id, cap] of Object.entries(expected)) {
    const here = `${service} ${id}`;
    const matches = entries.filter((item) => item["quotaId"] === id);
    if (matches.length === 0) {
      found.push(`${here}: missing from the live quotas`);
      continue;
    }
    for (const match of matches) {
      const dimensions = match["dimensionsInfos"];
      if (!Array.isArray(dimensions) || dimensions.length === 0) {
        found.push(`${here}: has no dimensions`);
        continue;
      }
      for (const dimension of dimensions as unknown[]) {
        const details = isRecord(dimension) ? dimension["details"] : undefined;
        if (!isRecord(details)) {
          found.push(`${here}: a dimension has no details`);
          continue;
        }
        // gcloud prints the int64 as a string; a number is read the same way, as its decimal text.
        const raw = details["value"] ?? "0";
        const value = typeof raw === "number" ? String(raw) : raw;
        if (typeof value !== "string" || !WHOLE.test(value)) {
          found.push(`${here}: a dimension's value is not a whole number`);
          continue;
        }
        // BigInt: unlimited is int64 max, beyond a safe JavaScript number.
        if (BigInt(value) > BigInt(cap))
          found.push(`${here}: live cap ${value} is above the expected ${cap}`);
      }
    }
  }
  return found;
}

export type GcloudRun = (args: readonly string[]) => { status: number | null; stdout: string };

/** Lists each service's live quotas and logs every problem; true when there are none. */
export function quotaCheck(caps: Caps, run: GcloudRun, log: (line: string) => void): boolean {
  const problems: string[] = [];
  let count = 0;
  for (const [service, expected] of Object.entries(caps.services)) {
    count += Object.keys(expected).length;
    const result = run([
      "quotas",
      "info",
      "list",
      `--service=${service}`,
      `--project=${caps.project}`,
      "--format=json(quotaId,dimensionsInfos)",
    ]);
    if (result.status !== 0) {
      problems.push(
        `${service}: gcloud quotas info list failed with exit status ${String(result.status)}`,
      );
      continue;
    }
    let live: unknown;
    try {
      live = JSON.parse(result.stdout);
    } catch {
      problems.push(`${service}: gcloud printed no JSON`);
      continue;
    }
    problems.push(...quotaProblems(service, expected, live));
  }
  for (const problem of problems) log(problem);
  if (problems.length === 0)
    log(`All ${count} Google daily caps are at or below their expected values.`);
  return problems.length === 0;
}

/**
 * Runs `command` with the given arguments; its stderr passes through for diagnosis and stdout is returned. A command
 * that cannot start throws. shortcut: shell false finds `gcloud` on Linux and macOS only (Windows ships gcloud.cmd);
 * the check runs in CI on Ubuntu.
 */
export function commandRun(command: string): GcloudRun {
  return (args) => {
    const result = spawnSync(command, args, {
      encoding: "utf8",
      shell: false,
      stdio: ["ignore", "pipe", "inherit"],
    });
    if (result.error) throw result.error;
    return { status: result.status, stdout: result.stdout };
  };
}

if (import.meta.main) {
  const caps = parseCaps(readFileSync(CAPS_FILE, "utf8"));
  if (!quotaCheck(caps, commandRun("gcloud"), (line) => console.log(line))) process.exitCode = 1;
}
