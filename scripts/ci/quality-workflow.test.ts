import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";
import { INSTALL_BUDGET_SECONDS } from "./install-playwright";
import {
  BROWSER_TIER_IF,
  WEB_OUTPUT,
  browserInstallTimeoutViolations,
  browserTierViolations,
  credentialedCacheViolations,
  credentialedMiseRetryViolations,
  installBudgetSeconds,
  installBudgetViolations,
  isCredentialed,
  playwrightProjects,
  setupDriftViolations,
  smokeProjectViolations,
  smokeShards,
  toParsedWorkflow,
  uncredentialedMiseCacheViolations,
  vitalsLabViolations,
  type DriftOptions,
  type ParsedWorkflow,
} from "./workflow-policy";

const text = readFileSync(".github/workflows/quality.yml", "utf8");
const config = readFileSync("playwright.config.ts", "utf8");
const quality = toParsedWorkflow("quality.yml", Bun.YAML.parse(text));

/** The steps that must be identical between `build` and `smoke`, and the one step only `build` has. */
const DRIFT_IDENTICAL = [
  "Check out the repository",
  "Install pinned tools with mise",
  "Install dependencies",
  "Resolve Playwright version and runner image",
  "Keep downloaded system packages in a cacheable directory",
  "Prepare the system package cache for saving",
  "Build the application",
];

const DRIFT: DriftOptions = {
  identical: DRIFT_IDENTICAL,
  // The bundle budget is checked once, by the Chromium job, because the bundle does not depend on the browser.
  // METRO-128: the lab spec runs once per CI run, in one build shard.
  onlyIn: { build: ["Check the bundle budget", "Run the web-vitals lab spec alone"] },
};

function job(workflow: ParsedWorkflow, id: string): Record<string, unknown> {
  const found = workflow.jobs[id];
  if (found === undefined) throw new Error(`No job ${id}`);
  return found;
}

function stepsOf(entry: Record<string, unknown>): Record<string, unknown>[] {
  const steps = entry["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return steps.filter(isRecord);
}

/** A string field, or "" when absent, so no value is ever stringified as an object. */
function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function cloneQuality(): ParsedWorkflow {
  return toParsedWorkflow("quality.yml", structuredClone(Bun.YAML.parse(text)));
}

function matrixInclude(workflow: ParsedWorkflow): unknown[] {
  const strategy = job(workflow, "smoke")["strategy"];
  const matrix = isRecord(strategy) ? strategy["matrix"] : undefined;
  const include = isRecord(matrix) ? matrix["include"] : undefined;
  if (!Array.isArray(include)) throw new Error("smoke has no matrix include");
  return include;
}

function stepNamed(workflow: ParsedWorkflow, id: string, name: string): Record<string, unknown> {
  const found = stepsOf(job(workflow, id)).find((step) => step["name"] === name);
  if (found === undefined) throw new Error(`No step ${name} in ${id}`);
  return found;
}

/** A one-job workflow with a single Playwright install step; `limit` is the YAML lines for its timeout. */
function installFixture(limit: string, command = "bun run playwright install"): ParsedWorkflow {
  return toParsedWorkflow(
    "fixture.yml",
    Bun.YAML.parse(`on: pull_request
jobs:
  one:
    runs-on: ubuntu-24.04
    steps:
      - name: Install browsers
${limit}        run: ${command} --with-deps chromium
`),
  );
}

/** A deep copy of quality.yml with one more step appended to a job, so the real file is never mutated. */
function withExtraStep(id: string, step: Record<string, unknown>): ParsedWorkflow {
  const copy = cloneQuality();
  const steps = job(copy, id)["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  steps.push(step);
  return copy;
}

test("METRO-90 the required check names are unchanged", () => {
  const names = Object.fromEntries(
    Object.entries(quality.jobs).map(([id, entry]) => [id, entry["name"]]),
  );
  expect(names["changes"]).toBe("Changes");
  expect(names["checks"]).toBe("Checks");
  expect(names["build"]).toBe("Build and smoke");
  expect(names["security"]).toBe("Security");
  expect(names["quality"]).toBe("Quality gates");
  expect(names["preview"]).toBe("Cloudflare preview");
});

test("METRO-90 Quality gates waits for the parallel smoke job; the preview waits for what runs on a pull request", () => {
  expect(job(quality, "quality")["needs"]).toEqual([
    "changes",
    "checks",
    "build",
    "smoke",
    "security",
  ]);
  // planning#203: `smoke` is skipped on pull requests, and a skipped need would skip the preview too.
  expect(job(quality, "preview")["needs"]).toEqual(["changes", "checks", "build", "security"]);
  expect(job(quality, "smoke")["needs"]).toEqual(["changes"]);
  expect(job(quality, "smoke")["if"]).toBe(BROWSER_TIER_IF);
  expect(job(quality, "build")["if"]).toBe("${{ needs.changes.outputs.docs_only != 'true' }}");
});

/** Evaluates a job `if` (a `${{ }}` expression over the three values it reads) the way Actions would for these cases. */
function runsWith(condition: string, event: string, docsOnly: string, web: string): boolean {
  const values: Record<string, string> = {
    "github.event_name": event,
    "needs.changes.outputs.docs_only": docsOnly,
    "needs.changes.outputs.web": web,
  };
  const tokens = [
    ...condition
      .replaceAll(/^\$\{\{\s*|\s*\}\}$/gu, "")
      .matchAll(/\|\||&&|==|!=|\(|\)|'[^']*'|[\w.]+/gu),
  ].map((match) => match[0]);
  let at = 0;
  const next = (): string => {
    const token = tokens[at++];
    if (token === undefined) throw new Error(`Unexpected end of ${condition}`);
    return token;
  };
  const operand = (token: string): string => {
    if (token.startsWith("'")) return token.slice(1, -1);
    const value = values[token];
    if (value === undefined && token !== "true" && token !== "false")
      throw new Error(`Unknown name ${token} in ${condition}`);
    return value ?? token;
  };
  // Grammar: or := and ("||" and)*, and := atom ("&&" atom)*, atom := "(" or ")" | operand (("==" | "!=") operand)?
  const atom = (): boolean => {
    const token = next();
    if (token === "(") {
      const inner = or();
      if (next() !== ")") throw new Error(`Missing ) in ${condition}`);
      return inner;
    }
    const left = operand(token);
    const operator = tokens[at];
    if (operator !== "==" && operator !== "!=") return left === "true";
    at++;
    return (left === operand(next())) === (operator === "==");
  };
  const and = (): boolean => {
    let result = atom();
    while (tokens[at] === "&&") {
      at++;
      result = atom() && result;
    }
    return result;
  };
  const or = (): boolean => {
    let result = and();
    while (tokens[at] === "||") {
      at++;
      result = and() || result;
    }
    return result;
  };
  const result = or();
  if (at !== tokens.length) throw new Error(`Unparsed tokens in ${condition}`);
  return result;
}

/** True when the condition would skip the browser matrix for a pull request that touches the web app. */
function skipsWebPullRequest(condition: string): boolean {
  return !runsWith(condition, "pull_request", "false", "true");
}

test("planning#212 smoke runs on a web pull request, on push and on dispatch, and skips the rest of the pull requests", () => {
  const condition = String(job(quality, "smoke")["if"]);
  expect(runsWith(condition, "pull_request", "false", "true")).toBe(true);
  expect(runsWith(condition, "push", "false", "true")).toBe(true);
  expect(runsWith(condition, "workflow_dispatch", "false", "true")).toBe(true);
  // A scripts-only pull request and a docs-only pull request run Chromium only.
  expect(runsWith(condition, "pull_request", "false", "false")).toBe(false);
  expect(runsWith(condition, "pull_request", "true", "false")).toBe(false);
  // A web pull request cannot skip it, and a missing `web` output does not run it (the gate then fails it).
  expect(skipsWebPullRequest(condition)).toBe(false);
  expect(runsWith(condition, "pull_request", "false", "")).toBe(false);
});

test("planning#212 policy mutations: a web pull request that could skip a browser matrix is flagged", () => {
  const where = "quality.yml:";
  const shape = `${where} job smoke must have if: ${BROWSER_TIER_IF}`;
  // Each of these lets a pull request that touches the web app skip the matrix.
  const unsafe = [
    // planning#203's rule: no browser matrix on any pull request.
    "${{ needs.changes.outputs.docs_only != 'true' && github.event_name != 'pull_request' }}",
    // the web test inverted, or a different value.
    "${{ needs.changes.outputs.docs_only != 'true' && (github.event_name != 'pull_request' || needs.changes.outputs.web == 'false') }}",
    "${{ needs.changes.outputs.docs_only != 'true' && (github.event_name != 'pull_request' || needs.changes.outputs.docs_only == 'true') }}",
    "${{ needs.changes.outputs.docs_only != 'true' && (github.event_name != 'pull_request' && needs.changes.outputs.web == 'false') }}",
    // never on a pull request, or never at all.
    "${{ needs.changes.outputs.docs_only != 'true' && github.event_name == 'push' }}",
    "${{ false }}",
  ];
  for (const condition of unsafe) {
    expect(skipsWebPullRequest(condition), condition).toBe(true);
    const copy = cloneQuality();
    job(copy, "smoke")["if"] = condition;
    expect(browserTierViolations(copy), condition).toEqual([shape]);
  }
  // Looser or reworded conditions that still run for a web pull request are flagged too: the policy is exact.
  for (const condition of [
    "${{ needs.changes.outputs.docs_only != 'true' && (github.event_name != 'pull_request' || needs.changes.outputs.web != 'false') }}",
    "${{ github.event_name != 'pull_request' || needs.changes.outputs.web == 'true' }}",
    "${{ needs.changes.outputs.docs_only != 'true' }}",
  ]) {
    const copy = cloneQuality();
    job(copy, "smoke")["if"] = condition;
    expect(browserTierViolations(copy), condition).toEqual([shape]);
  }
  // The `changes` job loses the `web` output, or maps it from the wrong place.
  const missing = `${where} job changes must output web: ${WEB_OUTPUT}`;
  for (const outputs of [
    { docs_only: "${{ steps.docs.outputs.docs_only }}" },
    { docs_only: "${{ steps.docs.outputs.docs_only }}", web: "true" },
    {
      docs_only: "${{ steps.docs.outputs.docs_only }}",
      web: "${{ steps.docs.outputs.docs_only }}",
    },
    undefined,
  ]) {
    const copy = cloneQuality();
    if (outputs === undefined) delete job(copy, "changes")["outputs"];
    else job(copy, "changes")["outputs"] = outputs;
    expect(browserTierViolations(copy), JSON.stringify(outputs)).toEqual([missing]);
  }
});

test("planning#203 pull requests run Chromium only; every browser runs on push and manual dispatch", () => {
  expect(browserTierViolations(quality)).toEqual([]);
  expect(BROWSER_TIER_IF).toBe(
    "${{ needs.changes.outputs.docs_only != 'true' && (github.event_name != 'pull_request' || needs.changes.outputs.web == 'true') }}",
  );
  const on = quality.doc["on"];
  expect(isRecord(on) ? Object.keys(on) : on).toEqual([
    "pull_request",
    "push",
    "workflow_dispatch",
  ]);
  // The four matrices of the push path keep today's shards.
  expect(Object.fromEntries(smokeShards(quality))).toMatchObject({
    firefox: ["1/4", "2/4", "3/4", "4/4"],
    webkit: ["1/6", "2/6", "3/6", "4/6", "5/6", "6/6"],
    "mobile-chrome": ["1/3", "2/3", "3/3"],
  });
});

test("planning#203 the tier check flags a non-Chromium browser on the pull request path", () => {
  const where = "quality.yml:";
  const shape = `${where} job smoke must have if: ${BROWSER_TIER_IF}`;
  // The matrix job loses its pull request exclusion, gets a looser one, or loses its `if`.
  for (const condition of [
    "${{ needs.changes.outputs.docs_only != 'true' }}",
    "${{ needs.changes.outputs.docs_only != 'true' || github.event_name != 'pull_request' }}",
    "${{ github.event_name != 'pull_request' }}",
    "${{ needs.changes.outputs.docs_only != 'true' && github.event_name == 'push' }}",
    true,
    undefined,
  ]) {
    const copy = cloneQuality();
    if (condition === undefined) delete job(copy, "smoke")["if"];
    else job(copy, "smoke")["if"] = condition;
    expect(browserTierViolations(copy), String(condition)).toEqual([shape]);
  }
  // Firefox or WebKit added to the Chromium job's pull request path.
  const project = cloneQuality();
  const run = stepNamed(project, "build", "Run browser smoke tests");
  run["run"] = `${textOf(run["run"])} --project=firefox`;
  expect(browserTierViolations(project)).toEqual([
    `${where} job build step Run browser smoke tests runs a non-Chromium Playwright project`,
  ]);
  const install = cloneQuality();
  const browsers = stepNamed(install, "build", "Install Playwright browsers");
  browsers["env"] = { BROWSERS: "webkit" };
  expect(browserTierViolations(install)).toEqual([
    `${where} job build step Install Playwright browsers installs a non-Chromium browser`,
  ]);
  // The same through the command line, and through a direct `playwright install`.
  for (const command of [
    "node scripts/ci/install-playwright.ts firefox",
    "bun run playwright install --with-deps webkit",
  ]) {
    const direct = cloneQuality();
    stepNamed(direct, "build", "Install Playwright browsers")["run"] = command;
    expect(browserTierViolations(direct), command).toEqual([
      `${where} job build step Install Playwright browsers installs a non-Chromium browser`,
    ]);
  }
  // The space and quoted forms of the flag, a second project after Chromium, and a project set through env or with.
  for (const flag of [
    "--project firefox",
    "--project   webkit",
    '--project="firefox"',
    "--project 'mobile-chrome'",
    "--project=chromium --project=firefox",
    "--project\tfirefox",
  ]) {
    const spaced = cloneQuality();
    const step = stepNamed(spaced, "build", "Run browser smoke tests");
    step["run"] = `bun run smoke -- ${flag}`;
    expect(browserTierViolations(spaced), flag).toEqual([
      `${where} job build step Run browser smoke tests runs a non-Chromium Playwright project`,
    ]);
  }
  for (const key of ["env", "with"]) {
    const viaValue = cloneQuality();
    stepNamed(viaValue, "build", "Run browser smoke tests")[key] = { ARGS: "--project firefox" };
    expect(browserTierViolations(viaValue), key).toEqual([
      `${where} job build step Run browser smoke tests runs a non-Chromium Playwright project`,
    ]);
  }
  // Chromium itself, in either form, is the allowed project.
  for (const flag of ["--project=chromium", "--project chromium", '--project "chromium"']) {
    const fine = cloneQuality();
    stepNamed(fine, "build", "Run browser smoke tests")["run"] = `bun run smoke -- ${flag}`;
    expect(browserTierViolations(fine), flag).toEqual([]);
  }
  // A new job that runs Firefox on every event.
  const extra = cloneQuality();
  extra.jobs["firefox-always"] = {
    "runs-on": "ubuntu-24.04",
    steps: [{ name: "Smoke", run: "bun run smoke -- --project=firefox" }],
  };
  expect(browserTierViolations(extra)).toEqual([
    `${where} job firefox-always step Smoke runs a non-Chromium Playwright project`,
  ]);
});

test("planning#203 the tier check flags a browser matrix or trigger removed from the push path", () => {
  const where = "quality.yml:";
  for (const trigger of ["push", "workflow_dispatch", "pull_request"]) {
    const copy = cloneQuality();
    const on = copy.doc["on"];
    if (!isRecord(on)) throw new Error("on is not a mapping");
    delete on[trigger];
    expect(browserTierViolations(copy), trigger).toEqual([
      `${where} the workflow does not run on ${trigger}`,
    ]);
  }
  for (const project of ["firefox", "webkit", "mobile-chrome"]) {
    const copy = cloneQuality();
    const include = matrixInclude(copy);
    include.splice(
      0,
      include.length,
      ...include.filter((entry) => isRecord(entry) && entry["project"] !== project),
    );
    expect(smokeProjectViolations(copy, config), project).toEqual([
      `${where} project ${project} is not smoked`,
    ]);
  }
  // Switching the matrix job off for every event is also caught: it is the `if` that carries the tier.
  const off = cloneQuality();
  job(off, "smoke")["if"] = "${{ false }}";
  expect(browserTierViolations(off)).toEqual([
    `${where} job smoke must have if: ${BROWSER_TIER_IF}`,
  ]);
});

test("METRO-90 the smoke runs every Playwright project, in the build job or the smoke matrix", () => {
  expect(playwrightProjects(config)).toEqual([
    "chromium",
    "firefox",
    "webkit",
    "mobile-chrome",
    "vitals-lab",
  ]);
  expect(smokeProjectViolations(quality, config)).toEqual([]);
});

test("METRO-168 every project runs as Playwright shards 1/N to N/N, each exactly once", () => {
  expect(Object.fromEntries(smokeShards(quality))).toEqual({
    chromium: ["1/4", "2/4", "3/4", "4/4"],
    firefox: ["1/4", "2/4", "3/4", "4/4"],
    webkit: ["1/6", "2/6", "3/6", "4/6", "5/6", "6/6"],
    "mobile-chrome": ["1/3", "2/3", "3/3"],
  });
  expect(job(quality, "build")["strategy"]).toEqual({
    "fail-fast": false,
    matrix: { shard: ["1/4", "2/4", "3/4", "4/4"] },
  });
});

/** The `workers` the Playwright config resolves to with `CI` set to `ci` (unset when omitted); null when it sets none. */
function workers(ci?: string): unknown {
  // The config reads CI when it loads, so each value gets a fresh process.
  const env: Record<string, string | undefined> = { ...process.env, CI: ci };
  if (ci === undefined) delete env["CI"];
  const run = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      "const c = (await import('./playwright.config.ts')).default; console.log(JSON.stringify(c.workers ?? null))",
    ],
    { env },
  );
  expect(run.exitCode, run.stderr.toString()).toBe(0);
  return JSON.parse(run.stdout.toString());
}

test("planning#183 CI runs one Playwright worker per shard, so shards do not starve the browser", () => {
  // Locally Playwright keeps its default (half the cores).
  expect(workers("true")).toBe(1);
  expect(workers("1")).toBe(1);
  expect(workers()).toBeNull();
}, 30000);

test("METRO-168 the shard check flags a missing, duplicated, malformed or uneven shard", () => {
  const where = "quality.yml: project";
  const lost = cloneQuality();
  matrixInclude(lost).pop();
  expect(smokeProjectViolations(lost, config)).toEqual([
    `${where} mobile-chrome shards 1/3, 2/3 do not cover 1/3 to 3/3 once each`,
  ]);
  const twice = cloneQuality();
  const include = matrixInclude(twice);
  include.push(structuredClone(include[0]));
  expect(smokeProjectViolations(twice, config)).toEqual([
    `${where} firefox shards 1/4, 2/4, 3/4, 4/4, 1/4 do not cover 1/4 to 4/4 once each`,
  ]);
  const uneven = cloneQuality();
  const first = matrixInclude(uneven)[0];
  if (!isRecord(first)) throw new Error("matrix entry is not an object");
  first["shard"] = "1/2";
  expect(smokeProjectViolations(uneven, config)).toEqual([
    `${where} firefox shards 1/2, 2/4, 3/4, 4/4 do not cover 1/2 to 2/2 once each`,
  ]);
  for (const shard of [undefined, "0/2", "1-2", 1]) {
    const bad = cloneQuality();
    const entry = matrixInclude(bad)[0];
    if (!isRecord(entry)) throw new Error("matrix entry is not an object");
    entry["shard"] = shard;
    expect(smokeProjectViolations(bad, config), String(shard)).toEqual([
      `${where} firefox has a shard that is not "k/N"`,
    ]);
  }
  const unsharded = cloneQuality();
  job(unsharded, "build")["strategy"] = { "fail-fast": false };
  expect(smokeProjectViolations(unsharded, config)).toEqual([
    `${where} chromium has a shard that is not "k/N"`,
  ]);
});

test("METRO-168 a failed shard never cancels the other shards: both matrices set fail-fast false", () => {
  for (const id of ["build", "smoke"]) {
    const strategy = job(quality, id)["strategy"];
    expect(isRecord(strategy) ? strategy["fail-fast"] : undefined, id).toBe(false);
    for (const value of [undefined, true, "false"]) {
      const copy = cloneQuality();
      const changed = job(copy, id)["strategy"];
      if (!isRecord(changed)) throw new Error("strategy is not an object");
      if (value === undefined) delete changed["fail-fast"];
      else changed["fail-fast"] = value;
      expect(smokeProjectViolations(copy, config), `${id} ${String(value)}`).toEqual([
        `quality.yml: job ${id} matrix does not set fail-fast: false`,
      ]);
    }
  }
});

test("METRO-168 both smoke run steps pass the matrix shard and keep the printed shuffle seed", () => {
  for (const id of ["build", "smoke"]) {
    const run = stepNamed(quality, id, "Run browser smoke tests");
    expect(textOf(run["run"]), id).toContain('--shard="$SHARD"');
    expect(textOf(run["run"]), id).toContain("bun run smoke -- --shuffle ");
    expect(isRecord(run["env"]) ? run["env"]["SHARD"] : undefined, id).toBe("${{ matrix.shard }}");
  }
  const where = "quality.yml: job";
  const noShard = cloneQuality();
  const step = stepNamed(noShard, "build", "Run browser smoke tests");
  step["run"] = textOf(step["run"]).replace(' --shard="$SHARD"', "");
  step["env"] = { SHARD: "1/1" };
  expect(smokeProjectViolations(noShard, config)).toEqual([
    `${where} build smoke run step does not pass --shard="$SHARD"`,
    `${where} build smoke run step SHARD is not the matrix shard`,
  ]);
  const unshuffled = cloneQuality();
  const smokeRun = stepNamed(unshuffled, "smoke", "Run browser smoke tests");
  smokeRun["run"] = textOf(smokeRun["run"]).replace("--shuffle ", "");
  expect(smokeProjectViolations(unshuffled, config)).toEqual([
    `${where} smoke smoke run step does not pass --shuffle`,
  ]);
});

test("METRO-168 each shard uploads its failure report under its own artifact name", () => {
  for (const id of ["build", "smoke"]) {
    const upload = stepNamed(quality, id, "Upload Playwright report and traces")["with"];
    expect(textOf(isRecord(upload) ? upload["name"] : undefined), id).toContain(
      "${{ strategy.job-index }}",
    );
  }
});

const LAB_STEP = "Run the web-vitals lab spec alone";

test("METRO-128 the lab spec runs once per CI run, alone, in the Chromium job after its smoke", () => {
  expect(vitalsLabViolations(quality, config)).toEqual([]);
  const step = stepNamed(quality, "build", LAB_STEP);
  expect(textOf(step["run"])).toBe("bun run smoke -- --shuffle --vitals-lab");
  // Not a project `dependencies` entry: a failed Chromium shard would skip the lab spec. `!cancelled()` runs it anyway.
  expect(step["if"]).toBe("${{ !cancelled() && matrix.shard == '1/4' }}");
  const names = stepsOf(job(quality, "build")).map((entry) => entry["name"]);
  expect(names.indexOf(LAB_STEP)).toBe(names.indexOf("Run browser smoke tests") + 1);
  // The four Chromium shards still cover every other test, and the lab step is not a smoke shard of its own.
  expect(smokeShards(quality).get("chromium")).toEqual(["1/4", "2/4", "3/4", "4/4"]);
  expect(smokeShards(quality).has("vitals-lab")).toBe(false);
});

test("METRO-128 the lab step check flags a missing, repeated, unbounded or misplaced lab step", () => {
  const where = "quality.yml: the web-vitals lab step";
  const set = (change: (step: Record<string, unknown>) => void): string[] => {
    const copy = cloneQuality();
    change(stepNamed(copy, "build", LAB_STEP));
    return vitalsLabViolations(copy, config);
  };
  const missing = cloneQuality();
  const buildSteps = job(missing, "build")["steps"];
  if (!Array.isArray(buildSteps)) throw new Error("steps is not a list");
  buildSteps.splice(
    buildSteps.findIndex((entry) => isRecord(entry) && entry["name"] === LAB_STEP),
    1,
  );
  expect(vitalsLabViolations(missing, config)).toEqual([
    `${where} must appear exactly once, found 0`,
  ]);
  const twice = withExtraStep("smoke", structuredClone(stepNamed(quality, "build", LAB_STEP)));
  expect(vitalsLabViolations(twice, config)).toEqual([
    `${where} must appear exactly once, found 2`,
  ]);
  // The `if` is exactly `!cancelled() && matrix.shard == '<shard>'` and the shard is in the matrix once: an `||`,
  // a trailing `&& false`, `always()`, `!=`, no shard or no `if` all run it in every shard, in none, or never.
  const shape = `${where} must have if: \${{ !cancelled() && matrix.shard == '<shard>' }}`;
  for (const condition of [
    "${{ !cancelled() }}",
    "${{ matrix.shard == '1/3' }}",
    "${{ !cancelled() || matrix.shard == '1/3' }}",
    "${{ !cancelled() && matrix.shard == '1/3' && false }}",
    "${{ always() && matrix.shard == '1/3' }}",
    "${{ !cancelled() && matrix.shard != '1/3' }}",
    "!cancelled() && matrix.shard == '1/3'",
  ]) {
    expect(
      set((step) => (step["if"] = condition)),
      condition,
    ).toEqual([shape]);
  }
  expect(set((step) => delete step["if"])).toEqual([shape]);
  expect(set((step) => (step["if"] = "${{ !cancelled() && matrix.shard == '1/9' }}"))).toEqual([
    `${where} names shard 1/9, which is not in the build matrix exactly once`,
  ]);
  // It runs `bun run smoke`, not some other command that mentions the flag.
  expect(set((step) => (step["run"] = "echo bun run smoke -- --shuffle --vitals-lab"))).toEqual([
    `${where} must run bun run smoke`,
  ]);
  // One plain command: a chain or a list would let a failure of the lab run be swallowed.
  for (const tail of [
    " || true",
    "; true",
    " && true",
    " | cat",
    " &",
    "\ntrue",
    " $(true)",
    " > /dev/null",
  ]) {
    expect(
      set((step) => (step["run"] = `bun run smoke -- --shuffle --vitals-lab${tail}`)),
      tail,
    ).toEqual([
      `${where} must be one plain command (no ||, &&, ;, |, &, redirect or substitution)`,
    ]);
  }
  // Its own run: no project, shard or worker count of its own, and a failure is never swallowed.
  for (const flag of ["--project=chromium", "--shard=1/3", "--workers=4"]) {
    expect(
      set((step) => (step["run"] = `bun run smoke -- --shuffle --vitals-lab ${flag}`)),
      flag,
    ).toEqual([`${where} must not pass --project, --shard or --workers`]);
  }
  expect(set((step) => (step["continue-on-error"] = true))).toEqual([
    `${where} must not continue on error`,
  ]);
  // In the Chromium job, after the smoke step it follows.
  const moved = cloneQuality();
  const moveSteps = job(moved, "build")["steps"];
  if (!Array.isArray(moveSteps)) throw new Error("steps is not a list");
  const index = moveSteps.findIndex((entry) => isRecord(entry) && entry["name"] === LAB_STEP);
  moveSteps.unshift(moveSteps.splice(index, 1).at(0) as unknown);
  expect(vitalsLabViolations(moved, config)).toEqual([
    `${where} does not run after the Chromium smoke step`,
  ]);
  const elsewhere = cloneQuality();
  const smokeSteps = job(elsewhere, "smoke")["steps"];
  if (!Array.isArray(smokeSteps)) throw new Error("steps is not a list");
  smokeSteps.push(structuredClone(stepNamed(quality, "build", LAB_STEP)));
  const buildOnly = job(elsewhere, "build")["steps"];
  if (!Array.isArray(buildOnly)) throw new Error("steps is not a list");
  buildOnly.splice(
    buildOnly.findIndex((entry) => isRecord(entry) && entry["name"] === LAB_STEP),
    1,
  );
  expect(vitalsLabViolations(elsewhere, config)).toEqual([`${where} is in job smoke, not build`]);
  expect(
    vitalsLabViolations(quality, config.replace('name: "vitals-lab"', 'name: "other"')),
  ).toEqual(["quality.yml: the Playwright config has no vitals-lab project"]);
});

test("METRO-90 the smoke check flags a dropped project, an unknown one and a wrong browser", () => {
  const dropped = cloneQuality();
  const include = matrixInclude(dropped);
  include.splice(
    0,
    include.length,
    ...include.filter((entry) => isRecord(entry) && entry["project"] !== "mobile-chrome"),
  );
  expect(smokeProjectViolations(dropped, config)).toEqual([
    "quality.yml: project mobile-chrome is not smoked",
  ]);
  include.push({ project: "opera", browsers: "chromium" });
  expect(smokeProjectViolations(dropped, config)).toContain("quality.yml: unknown project opera");
  const wrong = cloneQuality();
  const entry = matrixInclude(wrong)[0];
  if (!isRecord(entry)) throw new Error("matrix entry is not an object");
  entry["browsers"] = "webkit";
  expect(smokeProjectViolations(wrong, config)).toEqual([
    'quality.yml: smoke matrix project firefox installs "webkit", needs firefox',
  ]);
});

test("METRO-90 the smoke check flags a run step that ignores the matrix project or browsers", () => {
  const fixed = cloneQuality();
  stepNamed(fixed, "smoke", "Run browser smoke tests")["run"] = "bun run smoke -- --shuffle";
  expect(smokeProjectViolations(fixed, config)).toEqual([
    'quality.yml: smoke run step does not pass --project="$PROJECT"',
    'quality.yml: job smoke smoke run step does not pass --shard="$SHARD"',
  ]);
  const env = cloneQuality();
  const run = stepNamed(env, "smoke", "Run browser smoke tests");
  run["env"] = { PROJECT: "chromium", SHARD: "${{ matrix.shard }}" };
  expect(smokeProjectViolations(env, config)).toEqual([
    "quality.yml: smoke run step PROJECT is not the matrix project",
  ]);
  const browsers = cloneQuality();
  const install = stepNamed(browsers, "smoke", "Install Playwright browsers");
  install["run"] = textOf(install["run"]).replaceAll('"$BROWSERS"', "chromium");
  install["env"] = { BROWSERS: "chromium" };
  expect(smokeProjectViolations(browsers, config)).toEqual([
    'quality.yml: smoke install step does not install "$BROWSERS"',
    "quality.yml: smoke install step BROWSERS is not the matrix browsers",
  ]);
});

test("METRO-90 the smoke check flags a switched-off job or step", () => {
  const off = cloneQuality();
  job(off, "smoke")["if"] = false;
  stepNamed(off, "build", "Run browser smoke tests")["if"] = "${{ false }}";
  stepNamed(off, "smoke", "Build the application")["if"] = "false";
  expect(smokeProjectViolations(off, config)).toEqual([
    "quality.yml: job build step Run browser smoke tests is switched off",
    "quality.yml: job smoke is switched off",
    "quality.yml: job smoke step Build the application is switched off",
  ]);
});

test("METRO-90 build and smoke repeat the same setup with the same pinned actions", () => {
  expect(setupDriftViolations(quality, "build", "smoke", DRIFT)).toEqual([]);
});

test("METRO-90 the setup check flags a changed pin, changed run text and an unlisted tail step", () => {
  const drifted = cloneQuality();
  stepNamed(drifted, "smoke", "Check out the repository")["uses"] =
    "actions/checkout@0000000000000000000000000000000000000000";
  stepNamed(drifted, "smoke", "Install dependencies")["run"] = "bun install";
  expect(setupDriftViolations(drifted, "build", "smoke", DRIFT)).toEqual([
    'quality.yml: step "Check out the repository" uses a different action in build and smoke',
    'quality.yml: step "Install dependencies" differs between build and smoke',
  ]);
  // The bundle check is allowed only in build; without the allow-list it is a drift.
  expect(setupDriftViolations(quality, "build", "smoke", { identical: DRIFT_IDENTICAL })).toEqual([
    'quality.yml: step "Run the web-vitals lab spec alone" is only in build',
    'quality.yml: step "Check the bundle budget" is only in build',
  ]);
  // A tail step dropped from build (the report upload) is reported as only in smoke.
  const dropped = cloneQuality();
  const buildSteps = job(dropped, "build")["steps"];
  if (!Array.isArray(buildSteps)) throw new Error("steps is not a list");
  buildSteps.splice(
    buildSteps.findIndex(
      (step) => isRecord(step) && step["name"] === "Upload Playwright report and traces",
    ),
    1,
  );
  expect(setupDriftViolations(dropped, "build", "smoke", DRIFT)).toEqual([
    'quality.yml: step "Upload Playwright report and traces" is only in smoke',
  ]);
});

test("METRO-90 the setup check flags shared steps in a different order and a job without steps", () => {
  const swapped = cloneQuality();
  const smokeSteps = job(swapped, "smoke")["steps"];
  if (!Array.isArray(smokeSteps)) throw new Error("steps is not a list");
  const list: unknown[] = smokeSteps;
  const head = list.splice(0, 2);
  list.unshift(head[1], head[0]);
  expect(setupDriftViolations(swapped, "build", "smoke", DRIFT)).toEqual([
    "quality.yml: shared steps of build and smoke are in a different order",
  ]);
  expect(setupDriftViolations(quality, "build", "missing", DRIFT)).toEqual([
    "quality.yml: job build or missing has no steps",
  ]);
  expect(setupDriftViolations(quality, "missing", "smoke")).toEqual([
    "quality.yml: job missing or smoke has no steps",
  ]);
});

test("METRO-90 every Playwright install step has a step timeout of at most ten minutes", () => {
  expect(browserInstallTimeoutViolations([quality])).toEqual([]);
  for (const id of ["build", "smoke"]) {
    const install = stepNamed(quality, id, "Install Playwright browsers");
    expect(install["timeout-minutes"], id).toBe(10);
    // planning#209: one script retries the system dependencies and the browser download; a loop in the YAML is gone.
    expect(textOf(install["run"]), id).toBe('node scripts/ci/install-playwright.ts "$BROWSERS"');
    expect(install["continue-on-error"], id).toBeUndefined();
    expect(install["if"], id).toBeUndefined();
  }
});

test("planning#209 the install script's worst case fits inside the step limit and the job limit", () => {
  expect(installBudgetViolations([quality])).toEqual([]);
  for (const id of ["build", "smoke"]) {
    const install = stepNamed(quality, id, "Install Playwright browsers");
    const run = textOf(install["run"]);
    expect(installBudgetSeconds(run), id).toBe(INSTALL_BUDGET_SECONDS);
    // The step must end before the job does, or a persistent failure would show as a cancelled job.
    const jobLimit = job(quality, id)["timeout-minutes"];
    expect(Number(jobLimit) * 60, id).toBeGreaterThan(Number(install["timeout-minutes"]) * 60);
  }
});

test("planning#209 the budget check flags a step limit that cuts the retry and a command with no bounded retry", () => {
  const tight = cloneQuality();
  stepNamed(tight, "build", "Install Playwright browsers")["timeout-minutes"] = 5;
  expect(installBudgetViolations([tight])).toEqual([
    `quality.yml job build step Install Playwright browsers: retry budget ${String(INSTALL_BUDGET_SECONDS)} s does not fit in timeout-minutes 5`,
  ]);
  const noRetry = installFixture("        timeout-minutes: 5\n");
  expect(installBudgetViolations([noRetry])).toEqual([
    "fixture.yml job one step Install browsers: no bounded retry loop",
  ]);
  const unset = cloneQuality();
  delete stepNamed(unset, "smoke", "Install Playwright browsers")["timeout-minutes"];
  expect(installBudgetViolations([unset])).toEqual([
    `quality.yml job smoke step Install Playwright browsers: retry budget ${String(INSTALL_BUDGET_SECONDS)} s does not fit in timeout-minutes undefined`,
  ]);
  // A step that runs the script is found, whatever the spacing, and one that runs it with the retry removed is not accepted.
  const bare = cloneQuality();
  stepNamed(bare, "smoke", "Install Playwright browsers")["run"] =
    "bun run playwright install chromium";
  expect(installBudgetViolations([bare])).toEqual([
    "quality.yml job smoke step Install Playwright browsers: no bounded retry loop",
  ]);
});

test("METRO-90 the timeout check flags a missing, zero, oversized or non-numeric limit", () => {
  expect(browserInstallTimeoutViolations([installFixture("        timeout-minutes: 5\n")])).toEqual(
    [],
  );
  for (const [limit, found] of [
    ["", "undefined"],
    ["        timeout-minutes: 0\n", "0"],
    ["        timeout-minutes: 30\n", "30"],
    ['        timeout-minutes: "5"\n', '"5"'],
  ] as const)
    expect(browserInstallTimeoutViolations([installFixture(limit)])).toEqual([
      `fixture.yml job one step Install browsers: needs timeout-minutes between 1 and 10, found ${found}`,
    ]);
});

test("METRO-90 the timeout check sees an install command with extra spaces or tabs", () => {
  for (const command of ["bun run playwright  install", "bunx playwright\tinstall"])
    expect(browserInstallTimeoutViolations([installFixture("", command)])).toEqual([
      "fixture.yml job one step Install browsers: needs timeout-minutes between 1 and 10, found undefined",
    ]);
});

test("METRO-90 the caches are restored before the install and saved right after it, before the build and smoke steps", () => {
  for (const id of ["build", "smoke"]) {
    const steps = stepsOf(job(quality, id));
    const names = steps.map((step) => textOf(step["name"]));
    const at = (name: string) => names.indexOf(name);
    for (const [restore, save, path] of [
      ["Restore the system package cache", "Save the system package cache", "~/apt-archives"],
      [
        "Restore the Playwright browser cache",
        "Save the Playwright browser cache",
        "~/.cache/ms-playwright",
      ],
    ] as const) {
      const restoreStep = stepNamed(quality, id, restore);
      const saveStep = stepNamed(quality, id, save);
      expect(textOf(restoreStep["uses"]), id).toMatch(/^actions\/cache\/restore@[0-9a-f]{40}$/u);
      expect(textOf(saveStep["uses"]), id).toMatch(/^actions\/cache\/save@[0-9a-f]{40}$/u);
      expect(restoreStep["with"], id).toMatchObject({ path });
      expect(saveStep["with"], id).toMatchObject({ path });
      // Saved only when the restore missed, and under the exact key the restore tried.
      expect(textOf(saveStep["if"]), id).toContain("cache-hit != 'true'");
      expect(textOf(isRecord(saveStep["with"]) ? saveStep["with"]["key"] : ""), id).toContain(
        "cache-primary-key",
      );
      expect(at(restore), id).toBeLessThan(at("Install Playwright browsers"));
      expect(at(save), id).toBeGreaterThan(at("Install Playwright browsers"));
      // The build, smoke and report upload steps run after the save (bootstrap and the install ran before it).
      expect(at(save), id).toBeLessThan(at("Build the application"));
    }
    const inputs = stepNamed(quality, id, "Restore the system package cache")["with"];
    const key = textOf(isRecord(inputs) ? inputs["key"] : undefined);
    expect(key, id).toContain("steps.playwright.outputs.image");
    expect(key, id).toContain("steps.playwright.outputs.version");
  }
});

test("METRO-90 the preview job holds the Cloudflare token and restores no cache or shared artifact", () => {
  const preview = job(quality, "preview");
  expect(isCredentialed(quality, preview)).toBe(true);
  const uses = stepsOf(preview).map((step) => textOf(step["uses"]));
  expect(uses.filter((value) => /^actions\/(cache|download-artifact)/u.test(value))).toEqual([]);
  const mise = stepsOf(preview).find((step) => textOf(step["uses"]).startsWith("jdx/mise-action"));
  expect(isRecord(mise?.["with"]) ? mise["with"]["cache"] : undefined).toBe(false);
  expect(credentialedCacheViolations([quality])).toEqual([]);
});

test("METRO-90 the jobs that do restore caches hold no credential, so the cache rule does not reach them", () => {
  for (const id of ["checks", "build", "smoke", "security", "changes", "quality"])
    expect(isCredentialed(quality, job(quality, id)), id).toBe(false);
});

test("METRO-90 the credentialed cache rule fails when the preview job restores a cache", () => {
  for (const [step, expected] of [
    [
      { name: "Restore a cache", uses: "actions/cache@x", with: { path: "p", key: "k" } },
      "quality.yml job preview step Restore a cache: restores a cache",
    ],
    [
      { name: "Restore only", uses: "actions/cache/restore@x", with: { path: "p", key: "k" } },
      "quality.yml job preview step Restore only: restores a cache",
    ],
    [
      { name: "Save only", uses: "actions/cache/save@x", with: { path: "p", key: "k" } },
      "quality.yml job preview step Save only: restores a cache",
    ],
    [
      { name: "Fetch the build", uses: "actions/download-artifact@x", with: { name: "dist" } },
      "quality.yml job preview step Fetch the build: downloads a shared artifact",
    ],
    [
      { name: "Mise with cache", uses: "jdx/mise-action@x", with: { cache: true } },
      "quality.yml job preview step Mise with cache: mise-action without cache: false",
    ],
  ] as const)
    expect(credentialedCacheViolations([withExtraStep("preview", step)])).toEqual([expected]);
});

test("METRO-90 a composite action in the preview job is read and its cache is flagged", () => {
  const parsed = withExtraStep("preview", { name: "Setup", uses: "./.github/actions/setup" });
  expect(
    credentialedCacheViolations([parsed], () => ({
      runs: { using: "composite", steps: [{ name: "Cache", uses: "actions/cache@x" }] },
    })),
  ).toEqual([
    "quality.yml job preview step Setup (action ./.github/actions/setup) step Cache: restores a cache",
  ]);
});

const isMise = (step: Record<string, unknown>) =>
  textOf(step["uses"]).startsWith("jdx/mise-action");

function previewSteps(workflow: ParsedWorkflow): Record<string, unknown>[] {
  return stepsOf(job(workflow, "preview"));
}

test("METRO-97 the uncredentialed jobs keep mise-action's cache on and the rule rejects cache: false", () => {
  expect(uncredentialedMiseCacheViolations([quality])).toEqual([]);
  for (const id of ["changes", "checks", "build", "smoke", "security", "quality"])
    expect(stepsOf(job(quality, id)).filter(isMise), id).toHaveLength(1);
  for (const value of [false, "false"]) {
    const copy = cloneQuality();
    const mise = stepsOf(job(copy, "changes")).find(isMise);
    if (mise === undefined || !isRecord(mise["with"])) throw new Error("no mise step");
    mise["with"]["cache"] = value;
    expect(uncredentialedMiseCacheViolations([copy])).toEqual([
      "quality.yml job changes step Install pinned tools with mise: mise-action disables its cache",
    ]);
  }
  // The credentialed preview job is not this rule's business (it must disable the cache).
  const extra = withExtraStep("preview", { uses: "jdx/mise-action@x" });
  expect(uncredentialedMiseCacheViolations([extra])).toEqual([]);
});

test("METRO-97 the preview job installs mise without a cache but with a bounded retry chain", () => {
  expect(credentialedMiseRetryViolations([quality])).toEqual([]);
  const attempts = previewSteps(quality).filter(isMise);
  expect(attempts).toHaveLength(3);
  for (const step of attempts)
    expect(isRecord(step["with"]) ? step["with"]["cache"] : undefined).toBe(false);
  expect(credentialedCacheViolations([quality])).toEqual([]);
  // Every mise-action step in every job pins the same commit.
  const pins = new Set(
    Object.values(quality.jobs).flatMap((entry) =>
      stepsOf(entry)
        .filter(isMise)
        .map((step) => step["uses"]),
    ),
  );
  expect(pins.size).toBe(1);
});

const FIRST = "Install pinned tools with mise";
const SECOND = "Install pinned tools with mise (second attempt)";
const THIRD = "Install pinned tools with mise (third attempt)";
const WAIT_2 = "Wait before the second tool install";
const WAIT_3 = "Wait before the third tool install";

function named(steps: Record<string, unknown>[], name: string): Record<string, unknown> {
  const found = steps.find((step) => step["name"] === name);
  if (found === undefined) throw new Error(name);
  return found;
}

function mutatePreview(change: (steps: Record<string, unknown>[]) => void): string[] {
  const copy = cloneQuality();
  const steps = previewSteps(copy);
  change(steps);
  job(copy, "preview")["steps"] = steps;
  return credentialedMiseRetryViolations([copy]);
}

test("METRO-97 the retry rule fails a preview job whose chain is weakened", () => {
  const where = "quality.yml job preview step ";
  const single = mutatePreview((steps) => {
    for (const name of [SECOND, THIRD, WAIT_2, WAIT_3])
      steps.splice(steps.indexOf(named(steps, name)), 1);
    named(steps, FIRST)["continue-on-error"] = false;
  });
  expect(single).toEqual(["quality.yml job preview: mise install has no retry attempt"]);
  expect(mutatePreview((steps) => delete named(steps, FIRST)["continue-on-error"])).toEqual([
    `${where}${FIRST}: an earlier attempt must set continue-on-error: true`,
  ]);
  expect(mutatePreview((steps) => (named(steps, THIRD)["continue-on-error"] = true))).toEqual([
    `${where}${THIRD}: the last attempt must not continue on error`,
  ]);
  expect(mutatePreview((steps) => delete named(steps, SECOND)["timeout-minutes"])).toEqual([
    `${where}${SECOND}: needs timeout-minutes between 1 and 5`,
  ]);
  expect(mutatePreview((steps) => (named(steps, THIRD)["timeout-minutes"] = 6))).toEqual([
    `${where}${THIRD}: needs timeout-minutes between 1 and 5`,
  ]);
  expect(mutatePreview((steps) => (named(steps, SECOND)["if"] = "${{ always() }}"))).toEqual([
    `${where}${SECOND}: must run only when steps.mise1.outcome == 'failure'`,
  ]);
  expect(mutatePreview((steps) => delete named(steps, FIRST)["id"])).toEqual([
    `${where}${SECOND}: must run only when steps.undefined.outcome == 'failure'`,
    `${where}${SECOND}: its sleep step must run only when steps.undefined.outcome == 'failure'`,
  ]);
  expect(mutatePreview((steps) => (named(steps, WAIT_2)["run"] = "sleep 600"))).toEqual([
    `${where}${SECOND}: needs a "sleep N" step (N <= 120) directly before it`,
  ]);
  expect(mutatePreview((steps) => (named(steps, WAIT_3)["run"] = "echo hi"))).toEqual([
    `${where}${THIRD}: needs a "sleep N" step (N <= 120) directly before it`,
  ]);
});

test("METRO-97 the retry gates must be exactly the previous attempt's failure, with unique ids and a fitting budget", () => {
  const where = "quality.yml job preview step ";
  for (const extra of ["|| always()", "|| true", "&& always()"])
    expect(
      mutatePreview(
        (steps) =>
          (named(steps, SECOND)["if"] = `\${{ steps.mise1.outcome == 'failure' ${extra} }}`),
      ),
    ).toEqual([`${where}${SECOND}: must run only when steps.mise1.outcome == 'failure'`]);
  expect(mutatePreview((steps) => (named(steps, WAIT_2)["if"] = "${{ always() }}"))).toEqual([
    `${where}${SECOND}: its sleep step must run only when steps.mise1.outcome == 'failure'`,
  ]);
  expect(mutatePreview((steps) => delete named(steps, WAIT_3)["if"])).toEqual([
    `${where}${THIRD}: its sleep step must run only when steps.mise2.outcome == 'failure'`,
  ]);
  // The third attempt gated on the first attempt, not the one before it.
  expect(
    mutatePreview(
      (steps) => (named(steps, THIRD)["if"] = "${{ steps.mise1.outcome == 'failure' }}"),
    ),
  ).toEqual([`${where}${THIRD}: must run only when steps.mise2.outcome == 'failure'`]);
  // Duplicate ids: the second attempt reuses the first id, so the third attempt's gates also break.
  expect(mutatePreview((steps) => (named(steps, SECOND)["id"] = "mise1"))).toEqual([
    `${where}${THIRD}: must run only when steps.mise1.outcome == 'failure'`,
    `${where}${THIRD}: its sleep step must run only when steps.mise1.outcome == 'failure'`,
    "quality.yml job preview: mise attempt ids are not unique",
  ]);
  const withJobLimit = (limit: unknown) => {
    const copy = cloneQuality();
    job(copy, "preview")["timeout-minutes"] = limit;
    return credentialedMiseRetryViolations([copy]);
  };
  expect(job(quality, "preview")["timeout-minutes"]).toBe(20);
  expect(withJobLimit(15)).toEqual([
    "quality.yml job preview: retry chain 810 s plus 180 s margin does not fit in timeout-minutes 15",
  ]);
  expect(withJobLimit(null)).toEqual([
    "quality.yml job preview: retry chain 810 s plus 180 s margin does not fit in timeout-minutes null",
  ]);
  expect(withJobLimit(17)).toEqual([]);
});

test("METRO-97 the retry rule ignores uncredentialed jobs and credentialed jobs without mise", () => {
  expect(credentialedMiseRetryViolations([dropPreview(cloneQuality())])).toEqual([]);
  const bare = toParsedWorkflow(
    "fixture.yml",
    Bun.YAML.parse(
      "on: pull_request\njobs:\n  one:\n    environment: x\n    steps:\n      - run: echo\n",
    ),
  );
  expect(credentialedMiseRetryViolations([bare])).toEqual([]);
});

function dropPreview(workflow: ParsedWorkflow): ParsedWorkflow {
  const { preview: _removed, ...rest } = workflow.jobs;
  return { ...workflow, jobs: rest };
}
