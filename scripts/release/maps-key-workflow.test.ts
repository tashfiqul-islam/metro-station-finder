import { readFileSync, readdirSync } from "node:fs";

import {
  BOT_TERMS,
  SAME_REPOSITORY_TERM,
  PULL_REQUEST_EVENT_TERM,
  conjunction,
} from "../ci/workflow-policy";
import { isRecord } from "../lib/guards";

/**
 * planning#173 AC1: the deploy build steps carry the Maps key, each from its own GitHub environment, and nothing
 * else does. The key is public once built, so it may sit in a Bun step, but never at workflow or job level and
 * never in a job that runs pull request code from a fork.
 */
const DIR = ".github/workflows";
const text = (file: string) => readFileSync(`${DIR}/${file}`, "utf8");

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function job(file: string, name: string) {
  const jobs = record(record(Bun.YAML.parse(text(file)), file)["jobs"], "jobs");
  const found = record(jobs[name], `jobs.${name}`);
  const steps = found["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { job: found, steps: (steps as unknown[]).map((step, i) => record(step, `step ${i}`)) };
}

const count = (file: string, pattern: RegExp) => text(file).match(pattern)?.length ?? 0;

const stepNamed = (steps: Record<string, unknown>[], start: string) => {
  const found = steps.find((step) => String(step["name"]).startsWith(start));
  if (found === undefined) throw new Error(`No step named ${start}`);
  return found;
};

test("planning#173 the production build step reads the production environment's secret and sets the flag", () => {
  const { job: deploy, steps } = job("production-deploy.yml", "deploy");
  expect(record(deploy["environment"], "environment")["name"]).toBe("production");
  const build = stepNamed(steps, "Build");
  expect(build["run"]).toBe("bun run build");
  expect(build["env"]).toEqual({
    VITE_GOOGLE_MAPS_API_KEY: "${{ secrets.VITE_GOOGLE_MAPS_API_KEY }}",
    METRO_REQUIRE_MAPS_KEY: "1",
  });
});

test("planning#173 the preview build step reads the preview environment's secret and sets the flag", () => {
  const { job: preview, steps } = job("quality.yml", "preview");
  expect(record(preview["environment"], "environment")["name"]).toBe("preview");
  const build = stepNamed(steps, "Build the preview environment");
  expect(build["run"]).toBe("bun run build");
  expect(build["env"]).toEqual({
    CLOUDFLARE_ENV: "preview",
    VITE_GOOGLE_MAPS_API_KEY: "${{ secrets.GOOGLE_MAPS_API_KEY }}",
    METRO_REQUIRE_MAPS_KEY: "1",
  });
});

test("planning#173 the key is in no other step, job or workflow, and no repository-level name is used", () => {
  expect(count("production-deploy.yml", /secrets\.[A-Z_]*MAPS[A-Z_]*/gu)).toBe(1);
  expect(count("quality.yml", /secrets\.[A-Z_]*MAPS[A-Z_]*/gu)).toBe(1);
  expect(count("production-deploy.yml", /secrets\.VITE_GOOGLE_MAPS_API_KEY\b/gu)).toBe(1);
  expect(count("quality.yml", /secrets\.GOOGLE_MAPS_API_KEY\b/gu)).toBe(1);
  for (const file of readdirSync(DIR).filter(
    (name) => name !== "production-deploy.yml" && name !== "quality.yml",
  ))
    expect(text(file)).not.toMatch(/MAPS/u);
  // Neither workflow nor job env holds the key; only the build step does.
  for (const [file, name] of [
    ["production-deploy.yml", "deploy"],
    ["quality.yml", "preview"],
  ] as const) {
    const doc = record(Bun.YAML.parse(text(file)), file);
    expect(JSON.stringify(doc["env"] ?? {})).not.toContain("MAPS");
    expect(JSON.stringify(job(file, name).job["env"] ?? {})).not.toContain("MAPS");
  }
});

test("planning#173 the smoke after a rollback names no commit, so it does not require the key", () => {
  const { steps } = job("production-deploy.yml", "deploy");
  const smoke = stepNamed(steps, "Smoke production after the rollback");
  expect(smoke["run"]).toBe('node scripts/release/production.ts smoke "$PRODUCTION_URL"');
  expect(smoke["env"]).toBeUndefined();
  // Every smoke that proves the released commit passes it.
  for (const name of ["Smoke production and prove", "Smoke production again"])
    expect(String(stepNamed(steps, name)["run"])).toContain('"$PRODUCTION_URL" "$COMMIT"');
});

test("planning#173 the Quality build job and its smoke hold no key and do not set the flag", () => {
  const quality = text("quality.yml");
  const { steps: build } = job("quality.yml", "build");
  expect(JSON.stringify(build)).not.toMatch(/MAPS|secrets\./u);
  // The flag appears once, in the preview build step.
  expect(quality.match(/METRO_REQUIRE_MAPS_KEY/gu)).toHaveLength(1);
});

test("planning#173 the preview job runs only same-repository, non-bot pull requests, so no fork run sees the key", () => {
  const { job: preview } = job("quality.yml", "preview");
  const terms = conjunction(preview["if"]);
  if (terms === undefined) throw new Error("the preview if is missing or contains ||");
  for (const required of [PULL_REQUEST_EVENT_TERM, SAME_REPOSITORY_TERM, ...BOT_TERMS])
    expect(terms).toContain(required);
  expect(text("quality.yml")).not.toMatch(/pull_request_target/u);
});
