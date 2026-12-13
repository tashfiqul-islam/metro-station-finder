import { readFileSync } from "node:fs";
import { join } from "node:path";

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
