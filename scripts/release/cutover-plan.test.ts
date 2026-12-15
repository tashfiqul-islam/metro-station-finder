import { readFileSync } from "node:fs";
import { join } from "node:path";

import { FILTERED_PUSH_REF } from "../ci/changed-files";
import { isRecord } from "../lib/guards";

/**
 * METRO-61: the repository is cutover-ready. These read the real configuration, so a later edit that makes
 * the cutover more than the documented single flip fails here.
 */

const root = join(import.meta.dir, "..", "..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");

test("METRO-61 Renovate pins no base branch, so it follows the default branch after the switch", () => {
  const config: unknown = Bun.JSON5.parse(read(".github/renovate.json5"));
  expect(JSON.stringify(config)).toContain("minimumReleaseAge");
  expect(JSON.stringify(config)).not.toMatch(/"baseBranch/u);
});

test("METRO-61 quality.yml keeps the feature-branch push trigger until runbook step 6.3", () => {
  const parsed: unknown = Bun.YAML.parse(read(".github/workflows/quality.yml"));
  const on = Reflect.get(Object(parsed), "on") as unknown;
  const push = Reflect.get(Object(on), "push") as unknown;
  const branches = Reflect.get(Object(push), "branches") as unknown;
  expect(branches).toEqual(["feature/metro-rebuild", "main"]);
});

/** The branch filters of each pull_request and push trigger in a workflow file. */
function triggerBranches(file: string): Record<string, unknown> {
  const parsed: unknown = Bun.YAML.parse(read(`.github/workflows/${file}`));
  const on = isRecord(parsed) ? parsed["on"] : undefined;
  if (!isRecord(on)) throw new Error(`${file} has no on: map`);
  return Object.fromEntries(
    ["pull_request", "push"]
      .filter((event) => event in on)
      .map((event) => {
        const trigger = on[event];
        return [event, isRecord(trigger) ? trigger["branches"] : undefined];
      }),
  );
}

test("planning#282 main is the integration branch: CI triggers, the push filter and the base-branch documents name it", () => {
  const workflows = [
    "quality.yml",
    "codeql.yml",
    "dependency-review.yml",
    "reviewer-record.yml",
    "tracker-sync.yml",
    "windows.yml",
  ];
  for (const file of workflows) {
    const triggers = triggerBranches(file);
    expect(Object.keys(triggers).length, file).toBeGreaterThan(0);
    for (const [event, branches] of Object.entries(triggers))
      expect(branches, `${file} ${event}`).toContain("main");
  }
  expect(FILTERED_PUSH_REF).toBe("refs/heads/main");
  expect(read("CONTRIBUTING.md")).toContain("Open pull requests against `main`");
});
