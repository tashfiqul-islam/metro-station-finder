import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

/**
 * planning#173 AC1: each deploy build step reads the Maps key from its own GitHub environment and sets the flag that
 * makes a build without the key fail. Which steps may read the key at all is `secretViolations` (workflow-policy.ts).
 */
function steps(file: string, name: string): Record<string, unknown>[] {
  const doc: unknown = Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, "utf8"));
  const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? doc["jobs"] : {};
  const job = jobs[name];
  return isRecord(job) && Array.isArray(job["steps"])
    ? (job["steps"] as unknown[]).filter(isRecord)
    : [];
}

const stepNamed = (list: Record<string, unknown>[], start: string) => {
  const found = list.find((step) => String(step["name"]).startsWith(start));
  if (found === undefined) throw new Error(`No step named ${start}`);
  return found;
};

test("planning#173 each deploy build step reads its environment's key and requires it", () => {
  for (const [file, job, step, secret] of [
    ["production-deploy.yml", "deploy", "Build", "VITE_GOOGLE_MAPS_API_KEY"],
    ["quality.yml", "preview", "Build the preview environment", "GOOGLE_MAPS_API_KEY"],
  ] as const) {
    const build = stepNamed(steps(file, job), step);
    expect(build["run"], file).toBe("bun run build");
    expect(build["env"], file).toMatchObject({
      VITE_GOOGLE_MAPS_API_KEY: `\${{ secrets.${secret} }}`,
      METRO_REQUIRE_MAPS_KEY: "1",
    });
  }
});

test("planning#173 the smoke after a rollback names no commit, so it does not require the key", () => {
  const deploy = steps("production-deploy.yml", "deploy");
  const smoke = stepNamed(deploy, "Smoke production after the rollback");
  expect(smoke["run"]).toBe('node scripts/release/production.ts smoke "$PRODUCTION_URL"');
  expect(smoke["env"]).toBeUndefined();
  // Every smoke that proves the released commit passes it.
  for (const name of ["Smoke production and prove", "Smoke production again"])
    expect(String(stepNamed(deploy, name)["run"])).toContain('"$PRODUCTION_URL" "$COMMIT"');
});
