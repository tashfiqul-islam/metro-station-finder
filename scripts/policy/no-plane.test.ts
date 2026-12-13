import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { cleanGitEnv } from "../lib/git-env";

/**
 * planning#172 (ADR-0027): Plane is retired (ADR-0026) and releases are GitHub-native, so no workflow,
 * script or tool configuration may name a Plane credential or setting.
 */

const root = resolve(import.meta.dir, "..", "..");
const SELF = "scripts/policy/no-plane.test.ts";
const PLANE_NAME = /PLANE_/u;

function tracked(): string[] {
  const output = execFileSync(
    "git",
    ["ls-files", "--", ".github", "scripts", "package.json", "hk.pkl", "mise.toml"],
    { cwd: root, encoding: "utf8", env: cleanGitEnv() },
  );
  return output.split("\n").filter((file) => file !== "" && file !== SELF);
}

test("METRO-172 no workflow, script or tool configuration references a PLANE_ name", () => {
  const files = tracked();
  expect(files).toContain("scripts/release/cutover-preflight.ts");
  expect(files.some((file) => file.startsWith(".github/workflows/"))).toBe(true);
  const offenders = files.filter((file) => PLANE_NAME.test(readFileSync(join(root, file), "utf8")));
  expect(offenders).toEqual([]);
});

test("METRO-172 the cutover runbook names no Plane step or Plane release workflow", () => {
  // The runbook is an index plus parts (planning#200); read all of them, in order.
  const runbook = ["", "-switch", "-release"]
    .map((part) => readFileSync(join(root, `docs/agents/cutover-runbook${part}.md`), "utf8"))
    .join("\n");
  expect(runbook).toContain("gh release create $TAG");
  expect(runbook.match(/\bPlane\b|release-sync|release-draft/gu) ?? []).toEqual([]);
});
