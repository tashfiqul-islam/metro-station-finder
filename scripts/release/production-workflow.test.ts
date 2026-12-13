import { readFileSync, readdirSync } from "node:fs";

import { isRecord } from "../lib/guards";
import { PRODUCTION_WORKER } from "./production";

const DIR = ".github/workflows";
const workflow = readFileSync(`${DIR}/production-deploy.yml`, "utf8");

function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

function job(name: string) {
  const doc = record(Bun.YAML.parse(workflow), "workflow");
  const found = record(record(doc["jobs"], "jobs")[name], `jobs.${name}`);
  const steps = found["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { doc, job: found, steps: (steps as unknown[]).map((s, i) => record(s, `step ${i}`)) };
}

const TOKEN_CHECK_STEP = "Verify the Cloudflare token is active and not expiring within 14 days";

const stepNamed = (steps: Record<string, unknown>[], start: string) => {
  const found = steps.find((s) => String(s["name"]).startsWith(start));
  if (found === undefined) throw new Error(`No step named ${start}`);
  return found;
};

test("METRO-57 the workflow runs only on pushed v* tags and manual dispatch", () => {
  const { doc } = job("deploy");
  const triggers = record(doc["on"], "on");
  expect(new Set(Object.keys(triggers))).toEqual(new Set(["push", "workflow_dispatch"]));
  expect(record(triggers["push"], "push")).toEqual({
    tags: ["v[0-9]+.[0-9]+.[0-9]+"],
  });
  for (const trigger of ["pull_request", "pull_request_target", "workflow_run", "schedule"])
    expect(workflow).not.toContain(trigger);
});

test("METRO-57 the deploy job holds the production environment and is off until the owner enables it", () => {
  const { job: deploy } = job("deploy");
  expect(record(deploy["environment"], "environment")["name"]).toBe("production");
  expect(deploy["if"]).toBe("${{ vars.PRODUCTION_DEPLOY_ENABLED == 'true' }}");
  const { steps } = job("deploy");
  const guard = stepNamed(steps, "Refuse unless");
  expect(guard["run"]).toBe("node scripts/release/production.ts guard");
  expect(steps.indexOf(guard)).toBeLessThan(steps.indexOf(stepNamed(steps, "Build")));
  expect(String(record(guard["env"], "env")["PRODUCTION_DEPLOY_ENABLED"])).toContain(
    "vars.PRODUCTION_DEPLOY_ENABLED",
  );
  expect(JSON.stringify(guard["env"])).not.toContain("CLOUDFLARE_");
});

test("METRO-57 permissions are minimal and nothing else gets write access", () => {
  const { doc, job: deploy } = job("deploy");
  expect(doc["permissions"]).toEqual({});
  expect(deploy["permissions"]).toEqual({ contents: "read" });
  expect(workflow).not.toMatch(/id-token|pull-requests|contents: write|deployments:/u);
});

test("METRO-57 only one production deploy runs at a time and it is never cancelled midway", () => {
  const { doc } = job("deploy");
  expect(doc["concurrency"]).toEqual({ group: "production-deploy", "cancel-in-progress": false });
});

test("METRO-57 the production Worker is the only target and never a metro-scaffold-pr-* Worker", () => {
  expect(workflow).not.toContain("metro-scaffold-pr");
  expect(workflow.replaceAll("PREVIEW_SHA", "")).not.toMatch(/preview/iu);
  expect(workflow).not.toMatch(/CLOUDFLARE_ENVs*:/u);
  const { job: deploy } = job("deploy");
  expect(record(deploy["env"], "env")["WORKER"]).toBe(PRODUCTION_WORKER);
  const config = readFileSync("apps/api/wrangler.jsonc", "utf8");
  expect(config).toContain(`"name": "${PRODUCTION_WORKER}",`);
  for (const line of workflow
    .split("\n")
    .filter((l) => /wrangler (versions|rollback|deploy)/u.test(l)))
    expect(line).toContain('--name "$WORKER"');
  expect(workflow).not.toMatch(/wrangler deploy\b/u);
  expect(workflow).not.toMatch(/wrangler delete/u);
});

test("METRO-57 preview jobs never target the production Worker", () => {
  for (const file of readdirSync(DIR).filter((name) => name !== "production-deploy.yml")) {
    const text = readFileSync(`${DIR}/${file}`, "utf8");
    expect(text).not.toMatch(/WORKER:\s*metro-scaffold\s*$/mu);
    expect(text).not.toMatch(/--name\s+"?metro-scaffold"?(\s|$)/u);
    expect(text).not.toContain("environment: production");
    expect(text).not.toMatch(/name:\s*production\b/u);
  }
  const quality = readFileSync(`${DIR}/quality.yml`, "utf8");
  expect(quality).toContain("scripts/release/preview.ts name");
  expect(readFileSync("scripts/release/preview.ts", "utf8")).toContain('"metro-scaffold-pr-"');
});

test("METRO-57 the rollout uploads a version, stages it, smokes it, then rolls it out and smokes again", () => {
  const { steps } = job("deploy");
  const order = [
    "Record the version that serves production now",
    "Upload the new version",
    "Stage the new version at 0 percent",
    "Smoke the staged version",
    "Roll the new version out to 100 percent",
    "Smoke production and prove",
    "Soak",
    "Smoke production again",
  ].map((start) => steps.indexOf(stepNamed(steps, start)));
  expect(order.every((index, i) => index > (order[i - 1] ?? -1))).toBe(true);
  expect(String(stepNamed(steps, "Upload the new version")["run"])).toContain(
    "wrangler versions upload",
  );
  expect(String(stepNamed(steps, "Upload the new version")["run"])).toContain("--tag");
  expect(String(stepNamed(steps, "Stage the new version")["run"])).toContain(
    'versions deploy "$PREVIOUS@100%" "$VERSION@0%"',
  );
  expect(String(stepNamed(steps, "Roll the new version out")["run"])).toContain(
    'versions deploy "$VERSION@100%"',
  );
  for (const start of ["Stage", "Roll the new version out", "Roll back"])
    expect(String(stepNamed(steps, start)["run"])).toContain("--yes");
  expect(String(stepNamed(steps, "Smoke the staged")["run"])).toBe(
    'node scripts/release/production.ts smoke "$PRODUCTION_URL" "$COMMIT" "$VERSION"',
  );
});

test("METRO-57 a failed step rolls back to the previous version and smokes it", () => {
  const { steps } = job("deploy");
  const rollback = stepNamed(steps, "Roll back");
  expect(String(rollback["if"])).toContain("(failure() || cancelled())");
  expect(String(rollback["if"])).toContain("steps.stage.outcome != 'skipped'");
  expect(String(rollback["if"])).toContain("steps.previous.outputs.current != ''");
  expect(String(rollback["run"])).toBe(
    'bunx wrangler rollback "$PREVIOUS" --name "$WORKER" --message "Automatic rollback of $COMMIT after a failed deploy" --yes',
  );
  expect(steps.indexOf(rollback)).toBeGreaterThan(
    steps.indexOf(stepNamed(steps, "Smoke production again")),
  );
  expect(String(stepNamed(steps, "Smoke production after the rollback")["if"])).toContain(
    "(failure() || cancelled())",
  );
  // A run cancelled or timed out before staging has nothing to undo.
  expect(String(rollback["if"])).not.toContain("always()");
  expect(deployTimeout()).toBeGreaterThanOrEqual(15);
});

test("METRO-57 the Cloudflare token is set only on steps that call Wrangler, in a cache-free job", () => {
  const { job: deploy, steps } = job("deploy");
  expect(workflow).not.toContain("actions/cache");
  expect(JSON.stringify(deploy["env"])).not.toContain("CLOUDFLARE_");
  // Structural: any CLOUDFLARE_* key in a step's env (not a string search of the file).
  const holders = steps.filter((s) =>
    Object.keys(isRecord(s["env"]) ? s["env"] : {}).some((key) => key.startsWith("CLOUDFLARE_")),
  );
  expect(holders.map((s) => s["name"])).toEqual([
    "Require the Cloudflare credentials",
    TOKEN_CHECK_STEP,
    "Read the deployment that serves production now",
    "Upload the new version without deploying it",
    "Stage the new version at 0 percent",
    "Roll the new version out to 100 percent",
    "Roll back to the previous version",
  ]);
  expect(holders).toHaveLength(7);
  for (const step of holders.filter((s) => s["name"] !== TOKEN_CHECK_STEP)) {
    const run = typeof step["run"] === "string" ? step["run"] : "";
    expect(run).toMatch(/^(bunx wrangler|test -n)/u);
    expect(run).not.toMatch(/\b(node|bun run|bun install|npm)\b/u);
  }
  expect(holders.map((s) => s["name"]).join("\n")).not.toMatch(/Build|Install|Check out/u);
  const [checkout = {}] = steps;
  const tools = stepNamed(steps, "Install pinned tools");
  expect(record(checkout["with"], "checkout.with")["persist-credentials"]).toBe(false);
  expect(record(tools["with"], "tools.with")["cache"]).toBe(false);
  for (const step of steps)
    expect(typeof step["name"] === "string" && step["name"] !== "").toBe(true);
});

test("METRO-57 untrusted values reach shell code only through environment variables", () => {
  const runs = ["deploy"].flatMap((name) =>
    job(name).steps.flatMap((step) => (typeof step["run"] === "string" ? [step["run"]] : [])),
  );
  expect(runs.length).toBeGreaterThan(0);
  for (const run of runs) expect(run).not.toContain("${{");
});

test("METRO-172 the tag path deploys only: no Plane job, no release-sync dispatch, no Actions write", () => {
  const { doc } = job("deploy");
  expect(Object.keys(record(doc["jobs"], "jobs"))).toEqual(["deploy"]);
  expect(workflow).not.toMatch(/release-sync|release-draft|PLANE[_]|\bPlane\b/u);
  expect(workflow).not.toContain("actions: write");
  expect(workflow).not.toContain("gh workflow run");
});

test("METRO-174 the production token is checked for expiry before the upload, and only by the one reviewed script", () => {
  const { steps } = job("deploy");
  const check = stepNamed(steps, TOKEN_CHECK_STEP);
  expect(check["run"]).toBe("node scripts/release/cloudflare-token-check.ts");
  expect(check["timeout-minutes"]).toBe(3);
  expect(record(check["env"], "check.env")).toEqual({
    CLOUDFLARE_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN }}",
    CLOUDFLARE_ACCOUNT_ID: "${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
  });
  // A failing check stops the job: no continue-on-error, no always()/failure() condition.
  expect(check["continue-on-error"]).toBeUndefined();
  expect(check["if"]).toBeUndefined();
  const at = (start: string) => steps.indexOf(stepNamed(steps, start));
  expect(at("Require the Cloudflare credentials")).toBeLessThan(steps.indexOf(check));
  for (const later of ["Build", "Read the deployment", "Upload the new version", "Stage"])
    expect(steps.indexOf(check)).toBeLessThan(at(later));
  // The preview check script is the same file with the same 14-day limit.
  expect(readFileSync("scripts/release/cloudflare-token-check.ts", "utf8")).toContain(
    "EXPIRY_WARNING_DAYS = 14",
  );
  expect(workflow.match(/cloudflare-token-check\.ts/gu)).toHaveLength(1);
});

function deployTimeout(): number {
  const value = job("deploy").job["timeout-minutes"];
  if (typeof value !== "number") throw new Error("timeout-minutes is not a number");
  return value;
}

test("METRO-57 the tagged commit must be on main before any tool or repository script runs", () => {
  const { steps } = job("deploy");
  const [checkout = {}, lineage = {}] = steps;
  expect(String(checkout["uses"])).toStartWith("actions/checkout@");
  expect(record(checkout["with"], "checkout.with")["fetch-depth"]).toBe(0);
  expect(record(checkout["with"], "checkout.with")["persist-credentials"]).toBe(false);
  expect(String(lineage["name"])).toStartWith("Require the commit to be merged to main");
  const run = typeof lineage["run"] === "string" ? lineage["run"] : "";
  expect(run).toContain('git fetch --no-tags origin "+refs/heads/main:refs/remotes/origin/main"');
  expect(run).toContain('git merge-base --is-ancestor "$COMMIT" origin/main');
  expect(run).toContain("exit 1");
  expect(run).not.toMatch(/\b(node|bun|bunx|mise)\b/u);
  expect(record(lineage["env"], "lineage.env")).toEqual({ COMMIT: "${{ github.sha }}" });
  expect(JSON.stringify(lineage)).not.toMatch(/secrets\.|CLOUDFLARE_/u);
  const executors = steps.filter(
    (step) => typeof step["run"] === "string" && /\b(node|bun|bunx)\b/u.test(step["run"]),
  );
  for (const step of executors) expect(steps.indexOf(step)).toBeGreaterThan(1);
  expect(steps.indexOf(stepNamed(steps, "Install pinned tools"))).toBeGreaterThan(1);
  expect(JSON.stringify(steps.slice(0, 2))).not.toContain("secrets.");
});

/** The one reviewed token-check step, exactly: name, command and the two variables it may hold. */
function isReviewedTokenCheck(step: Record<string, unknown>): boolean {
  return (
    step["name"] === TOKEN_CHECK_STEP &&
    step["run"] === "node scripts/release/cloudflare-token-check.ts" &&
    JSON.stringify(step["env"]) ===
      JSON.stringify({
        CLOUDFLARE_API_TOKEN: "${{ secrets.CLOUDFLARE_API_TOKEN }}",
        CLOUDFLARE_ACCOUNT_ID: "${{ vars.CLOUDFLARE_ACCOUNT_ID }}",
      })
  );
}

/**
 * The one reviewed build step (planning#173): exactly the build command with the Maps key and the flag. The key
 * is public once built (referrer-restricted), unlike the Cloudflare token, and the step holds nothing else.
 */
function isReviewedBuild(step: Record<string, unknown>): boolean {
  return (
    String(step["name"]).startsWith("Build with the default configuration") &&
    step["run"] === "bun run build" &&
    JSON.stringify(step["env"]) ===
      JSON.stringify({
        VITE_GOOGLE_MAPS_API_KEY: "${{ secrets.VITE_GOOGLE_MAPS_API_KEY }}",
        METRO_REQUIRE_MAPS_KEY: "1",
      })
  );
}

/** Steps that run Node or Bun and receive a secret, except the reviewed token check and the reviewed build. */
function unreviewedSecretRunners(steps: Record<string, unknown>[]): Record<string, unknown>[] {
  return steps.filter(
    (step) =>
      typeof step["run"] === "string" &&
      /\b(node|bun)\b/u.test(step["run"]) &&
      JSON.stringify(step["env"] ?? {}).includes("secrets.") &&
      !isReviewedTokenCheck(step) &&
      !isReviewedBuild(step),
  );
}

test("METRO-57 no step that runs Node or Bun ever receives the Cloudflare token", () => {
  const { steps } = job("deploy");
  const runners = steps.filter(
    (step) => typeof step["run"] === "string" && /\b(node|bun)\b/u.test(step["run"]),
  );
  expect(runners.length).toBeGreaterThan(0);
  // One reviewed exception (METRO-174, ADR-0012 amendment): the token check, matched by name, command and
  // environment. It sends the token only in an Authorization header and prints fixed text, HTTP status
  // codes, a known status word and the expiry date; never the token or other response text
  // (cloudflare-token-check.ts). Nothing else.
  expect(steps.filter(isReviewedTokenCheck)).toHaveLength(1);
  expect(steps.filter(isReviewedBuild)).toHaveLength(1);
  expect(unreviewedSecretRunners(steps)).toEqual([]);
  const credentials = stepNamed(steps, "Require the Cloudflare credentials");
  expect(String(credentials["run"])).toContain('test -n "$CLOUDFLARE_API_TOKEN"');
  expect(steps.indexOf(credentials)).toBeGreaterThan(
    steps.indexOf(stepNamed(steps, "Refuse unless")),
  );
  expect(steps.indexOf(credentials)).toBeLessThan(steps.indexOf(stepNamed(steps, "Build")));
});

test("METRO-174 the exemption fails for a same-named step with another command or another secret", () => {
  const { steps } = job("deploy");
  const index = steps.indexOf(stepNamed(steps, TOKEN_CHECK_STEP));
  const withStep = (replacement: Record<string, unknown>) =>
    steps.map((step, i) => (i === index ? replacement : step));
  const reviewed = steps[index] ?? {};
  const otherCommand = { ...reviewed, run: "node scripts/release/production.ts label" };
  const extraSecret = {
    ...reviewed,
    env: { ...record(reviewed["env"], "env"), OTHER: "${{ secrets.OTHER }}" },
  };
  const swappedSecret = {
    ...reviewed,
    env: { ...record(reviewed["env"], "env"), CLOUDFLARE_API_TOKEN: "${{ secrets.OTHER }}" },
  };
  expect(unreviewedSecretRunners(steps)).toEqual([]);
  for (const mutated of [otherCommand, extraSecret, swappedSecret])
    expect(unreviewedSecretRunners(withStep(mutated))).toEqual([mutated]);
  // A second step with the same name is a second step to review, not a second exemption.
  expect(unreviewedSecretRunners([...steps, otherCommand])).toEqual([otherCommand]);
});

test("planning#173 the build exemption fails for the Cloudflare token or another secret in the build step", () => {
  const { steps } = job("deploy");
  const index = steps.indexOf(stepNamed(steps, "Build"));
  const reviewed = steps[index] ?? {};
  expect(unreviewedSecretRunners(steps)).toEqual([]);
  const mutations: Record<string, unknown>[] = [];
  for (const extra of ["CLOUDFLARE_API_TOKEN", "OTHER"])
    mutations.push({
      ...reviewed,
      env: { ...record(reviewed["env"], "env"), [extra]: `\${{ secrets.${extra} }}` },
    });
  // Another command in the same step, and the same step under another name, are not the reviewed build.
  mutations.push({ ...reviewed, run: "bun run build && node x" }, { ...reviewed, name: "Compile" });
  for (const mutated of mutations)
    expect(unreviewedSecretRunners(steps.map((step, i) => (i === index ? mutated : step)))).toEqual(
      [mutated],
    );
});

test("METRO-57 the Wrangler outputs are parsed by steps that hold no secret", () => {
  const { steps } = job("deploy");
  for (const name of [
    "Record the version that serves production now",
    "Read the uploaded version id",
  ]) {
    const step = stepNamed(steps, name);
    expect(String(step["run"])).toStartWith("node scripts/release/production.ts ");
    expect(step["env"]).toBeUndefined();
  }
});
