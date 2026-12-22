import { readFileSync, readdirSync } from "node:fs";

import { isRecord } from "../lib/guards";
import { PRODUCTION_WORKER } from "./production";

type Step = Record<string, unknown>;

const DIR = ".github/workflows";
const workflow = readFileSync(`${DIR}/production-deploy.yml`, "utf8");

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

/** A workflow's parsed document, one job of it and that job's steps. */
function job(name: string, file = "production-deploy.yml") {
  const doc = record(Bun.YAML.parse(readFileSync(`${DIR}/${file}`, "utf8")), file);
  const found = record(record(doc["jobs"], "jobs")[name], `jobs.${name}`);
  const steps = found["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { doc, job: found, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

const { doc, job: deploy, steps } = job("deploy");
const TOKEN_CHECK_STEP = "Verify the Cloudflare token is active and not expiring within 14 days";

const stepNamed = (list: Step[], start: string) => {
  const found = list.find((s) => String(s["name"]).startsWith(start));
  if (found === undefined) throw new Error(`No step named ${start}`);
  return found;
};
const at = (start: string) => steps.indexOf(stepNamed(steps, start));
const runOf = (start: string) => String(stepNamed(steps, start)["run"]);
const runText = (step: Step): string => (typeof step["run"] === "string" ? step["run"] : "");

test("METRO-57 METRO-172 the workflow runs only on pushed v* tags and manual dispatch, one deploy job at a time, never cancelled", () => {
  const triggers = record(doc["on"], "on");
  expect(new Set(Object.keys(triggers))).toEqual(new Set(["push", "workflow_dispatch"]));
  expect(triggers["push"]).toEqual({ tags: ["v[0-9]+.[0-9]+.[0-9]+"] });
  expect(doc["concurrency"]).toEqual({ group: "production-deploy", "cancel-in-progress": false });
  // Dispatching another workflow needs `actions: write`, which `permissionViolations` rejects.
  expect(Object.keys(record(doc["jobs"], "jobs"))).toEqual(["deploy"]);
});

test("METRO-57 the deploy job holds the production environment and is off until the owner enables it", () => {
  expect(deploy["if"]).toBe("${{ vars.PRODUCTION_DEPLOY_ENABLED == 'true' }}");
  const guard = stepNamed(steps, "Refuse unless");
  expect(guard["run"]).toBe("node scripts/release/production.ts guard");
  expect(steps.indexOf(guard)).toBeLessThan(at("Build"));
  expect(String(record(guard["env"], "env")["PRODUCTION_DEPLOY_ENABLED"])).toContain(
    "vars.PRODUCTION_DEPLOY_ENABLED",
  );
  expect(JSON.stringify(guard["env"])).not.toContain("CLOUDFLARE_");
});

test("METRO-57 the production Worker is the only target, and no other workflow targets it", () => {
  expect(workflow).not.toContain("metro-scaffold-pr");
  expect(workflow.replaceAll("PREVIEW_SHA", "")).not.toMatch(/preview/iu);
  expect(workflow).not.toMatch(/CLOUDFLARE_ENVs*:/u);
  expect(record(deploy["env"], "env")["WORKER"]).toBe(PRODUCTION_WORKER);
  expect(readFileSync("apps/api/wrangler.jsonc", "utf8")).toContain(
    `"name": "${PRODUCTION_WORKER}",`,
  );
  for (const line of workflow.split("\n").filter((l) => /wrangler (versions|rollback)/u.test(l)))
    expect(line).toContain('--name "$WORKER"');
  expect(workflow).not.toMatch(/wrangler (deploy\b|delete)/u);
  for (const file of readdirSync(DIR).filter((name) => name !== "production-deploy.yml")) {
    const text = readFileSync(`${DIR}/${file}`, "utf8");
    expect(text).not.toMatch(/WORKER:\s*metro-scaffold\s*$/mu);
    expect(text).not.toMatch(/--name\s+"?metro-scaffold"?(\s|$)/u);
  }
  expect(readFileSync(`${DIR}/quality.yml`, "utf8")).toContain("scripts/release/preview.ts name");
  expect(readFileSync("scripts/release/preview.ts", "utf8")).toContain('"metro-scaffold-pr-"');
});

test("METRO-57 the rollout uploads a version, stages it, smokes it, then rolls it out and smokes again", () => {
  const order = [
    "Record the version that serves production now",
    "Upload the new version",
    "Stage the new version at 0 percent",
    "Smoke the staged version",
    "Roll the new version out to 100 percent",
    "Smoke production and prove",
    "Soak",
    "Smoke production again",
  ].map(at);
  expect(order.every((index, i) => index > (order[i - 1] ?? -1))).toBe(true);
  expect(runOf("Upload the new version")).toMatch(/wrangler versions upload.*--tag/su);
  expect(runOf("Stage the new version")).toContain(
    'versions deploy "$PREVIOUS@100%" "$VERSION@0%"',
  );
  expect(runOf("Roll the new version out")).toContain('versions deploy "$VERSION@100%"');
  for (const start of ["Stage", "Roll the new version out", "Roll back"])
    expect(runOf(start)).toContain("--yes");
  expect(runOf("Smoke the staged")).toBe(
    'node scripts/release/production.ts smoke "$PRODUCTION_URL" "$COMMIT" "$VERSION"',
  );
});

test("METRO-57 a failed step rolls back to the previous version and smokes it", () => {
  const rollback = stepNamed(steps, "Roll back");
  const condition = String(rollback["if"]);
  for (const part of [
    "(failure() || cancelled())",
    "steps.stage.outcome != 'skipped'",
    "steps.previous.outputs.current != ''",
  ])
    expect(condition).toContain(part);
  // A run cancelled or timed out before staging has nothing to undo.
  expect(condition).not.toContain("always()");
  expect(rollback["run"]).toBe(
    'bunx wrangler rollback "$PREVIOUS" --name "$WORKER" --message "Automatic rollback of $COMMIT after a failed deploy" --yes',
  );
  expect(steps.indexOf(rollback)).toBeGreaterThan(at("Smoke production again"));
  expect(String(stepNamed(steps, "Smoke production after the rollback")["if"])).toContain(
    "(failure() || cancelled())",
  );
  expect(deploy["timeout-minutes"]).toBeGreaterThanOrEqual(15);
});

test("METRO-57 every step that holds a Cloudflare name only runs Wrangler or a presence test, and no run holds an expression", () => {
  const holders = steps.filter((s) =>
    Object.keys(isRecord(s["env"]) ? s["env"] : {}).some((key) => key.startsWith("CLOUDFLARE_")),
  );
  expect(holders.length).toBeGreaterThan(0);
  for (const step of holders.filter((s) => s["name"] !== TOKEN_CHECK_STEP)) {
    const run = typeof step["run"] === "string" ? step["run"] : "";
    expect(run).toMatch(/^(bunx wrangler|test -n)/u);
    expect(run).not.toMatch(/\b(node|bun run|bun install|npm)\b/u);
  }
  // Untrusted values reach shell code only through environment variables.
  for (const step of steps) expect(runText(step)).not.toContain("${{");
});

test("METRO-174 the production token is checked for expiry before the upload, and only by the one reviewed script", () => {
  const check = stepNamed(steps, TOKEN_CHECK_STEP);
  expect(check["run"]).toBe("node scripts/release/cloudflare-token-check.ts");
  // A failing check stops the job: no continue-on-error, no always()/failure() condition.
  expect(check["continue-on-error"]).toBeUndefined();
  expect(check["if"]).toBeUndefined();
  expect(at("Require the Cloudflare credentials")).toBeLessThan(steps.indexOf(check));
  for (const later of ["Build", "Read the deployment", "Upload the new version", "Stage"])
    expect(steps.indexOf(check)).toBeLessThan(at(later));
  expect(workflow.match(/cloudflare-token-check\.ts/gu)).toHaveLength(1);
});

test("METRO-57 the tagged commit must be on main before any tool or repository script runs", () => {
  const [checkout = {}, lineage = {}] = steps;
  expect(String(checkout["uses"])).toStartWith("actions/checkout@");
  expect(checkout["with"]).toMatchObject({ "fetch-depth": 0, "persist-credentials": false });
  expect(String(lineage["name"])).toStartWith("Require the commit to be merged to main");
  const run = String(lineage["run"]);
  expect(run).toContain('git fetch --no-tags origin "+refs/heads/main:refs/remotes/origin/main"');
  expect(run).toContain('git merge-base --is-ancestor "$COMMIT" origin/main');
  expect(run).toContain("exit 1");
  expect(run).not.toMatch(/\b(node|bun|bunx|mise)\b/u);
  expect(lineage["env"]).toEqual({ COMMIT: "${{ github.sha }}" });
  expect(JSON.stringify(steps.slice(0, 2))).not.toMatch(/secrets\.|CLOUDFLARE_/u);
  for (const step of steps.filter((s) => /\b(node|bun|bunx)\b/u.test(runText(s))))
    expect(steps.indexOf(step)).toBeGreaterThan(1);
  expect(at("Install pinned tools")).toBeGreaterThan(1);
});

/** The one reviewed token-check step, exactly: name, command and the two variables it may hold. */
const isReviewedTokenCheck = (step: Step): boolean =>
  step["name"] === TOKEN_CHECK_STEP &&
  step["run"] === "node scripts/release/cloudflare-token-check.ts" &&
  JSON.stringify(step["env"]) ===
    JSON.stringify({
      CLOUDFLARE_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN }}",
      CLOUDFLARE_ACCOUNT_ID: "${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
    });

/**
 * The one reviewed build step (planning#173): exactly the build command with the Maps key and the flag. The key
 * is public once built (referrer-restricted), unlike the Cloudflare token, and the step holds nothing else.
 */
const isReviewedBuild = (step: Step): boolean =>
  String(step["name"]).startsWith("Build with the default configuration") &&
  step["run"] === "bun run build" &&
  JSON.stringify(step["env"]) ===
    JSON.stringify({
      VITE_GOOGLE_MAPS_API_KEY: "${{ secrets.VITE_GOOGLE_MAPS_API_KEY }}",
      METRO_REQUIRE_MAPS_KEY: "1",
    });

/** Steps that run Node or Bun and receive a secret, except the reviewed token check and the reviewed build. */
const unreviewedSecretRunners = (list: Step[]): Step[] =>
  list.filter(
    (step) =>
      /\b(node|bun)\b/u.test(runText(step)) &&
      JSON.stringify(step["env"] ?? {}).includes("secrets.") &&
      !isReviewedTokenCheck(step) &&
      !isReviewedBuild(step),
  );

test("METRO-57 no step that runs Node or Bun ever receives the Cloudflare token", () => {
  // One reviewed exception (METRO-174, ADR-0012 amendment): the token check, matched by name, command and
  // environment. It sends the token only in an Authorization header and prints fixed text, HTTP status
  // codes, a known status word and the expiry date; never the token or other response text.
  expect(steps.filter(isReviewedTokenCheck)).toHaveLength(1);
  expect(steps.filter(isReviewedBuild)).toHaveLength(1);
  expect(unreviewedSecretRunners(steps)).toEqual([]);
  expect(runOf("Require the Cloudflare credentials")).toContain('test -n "$CLOUDFLARE_API_TOKEN"');
  expect(at("Require the Cloudflare credentials")).toBeGreaterThan(at("Refuse unless"));
  expect(at("Require the Cloudflare credentials")).toBeLessThan(at("Build"));
});

const otherSecret = (step: Step): Step => ({
  ...step,
  env: { ...record(step["env"], "env"), CLOUDFLARE_API_TOKEN: "${{ secrets.OTHER }}" },
});

test("METRO-174 planning#173 the token-check and build exemptions fail for another command or another secret", () => {
  for (const [start, change] of [
    [
      TOKEN_CHECK_STEP,
      (step: Step) => ({ ...step, run: "node scripts/release/production.ts label" }),
    ],
    [TOKEN_CHECK_STEP, otherSecret],
    ["Build", otherSecret],
    ["Build", (step: Step) => ({ ...step, run: "bun run build && node x" })],
  ] as const) {
    const index = at(start);
    const mutated = change(steps[index] ?? {});
    expect(unreviewedSecretRunners(steps.map((step, i) => (i === index ? mutated : step)))).toEqual(
      [mutated],
    );
  }
});

test("METRO-57 the Wrangler outputs are parsed by steps that hold no secret", () => {
  for (const name of [
    "Record the version that serves production now",
    "Read the uploaded version id",
  ]) {
    expect(runOf(name)).toStartWith("node scripts/release/production.ts ");
    expect(stepNamed(steps, name)["env"]).toBeUndefined();
  }
});

test("planning#173 each deploy build step reads its environment's Maps key and requires it", () => {
  for (const [file, name, step, secret] of [
    ["production-deploy.yml", "deploy", "Build", "VITE_GOOGLE_MAPS_API_KEY"],
    ["quality.yml", "preview", "Build the preview environment", "GOOGLE_MAPS_API_KEY"],
  ] as const) {
    const build = stepNamed(job(name, file).steps, step);
    expect(build["run"], file).toBe("bun run build");
    expect(build["env"], file).toMatchObject({
      VITE_GOOGLE_MAPS_API_KEY: `\${{ secrets.${secret} }}`,
      METRO_REQUIRE_MAPS_KEY: "1",
    });
  }
});

test("planning#173 the smoke after a rollback names no commit, so it does not require the key", () => {
  const smoke = stepNamed(steps, "Smoke production after the rollback");
  expect(smoke["run"]).toBe('node scripts/release/production.ts smoke "$PRODUCTION_URL"');
  expect(smoke["env"]).toBeUndefined();
  // Every smoke that proves the released commit passes it.
  for (const name of ["Smoke production and prove", "Smoke production again"])
    expect(runOf(name)).toContain('"$PRODUCTION_URL" "$COMMIT"');
});
