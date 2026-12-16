import { isRecord } from "../lib/guards.ts";
import { INSTALL_BUDGET_SECONDS } from "./install-playwright.ts";

/** One parsed workflow file: its name, the whole document and its jobs. */
export interface ParsedWorkflow {
  file: string;
  doc: Record<string, unknown>;
  jobs: Record<string, Record<string, unknown>>;
}

/** Reads a local composite action (`uses: ./path`) as a parsed action.yml, or undefined when it is missing. */
export type ReadAction = (path: string) => unknown;

/** The only `cancel-in-progress` expression allowed besides absent or false (METRO-59). */
export const PULL_REQUEST_ONLY_CANCEL = "${{ github.event_name == 'pull_request' }}";
/** Terms every credentialed pull request job must AND together in its `if` (METRO-47). */
export const BOT_TERMS = [
  "!endsWith(github.actor, '[bot]')",
  "!endsWith(github.event.pull_request.user.login, '[bot]')",
  "github.event.pull_request.user.type != 'Bot'",
  "github.event.sender.type != 'Bot'",
] as const;
export const SAME_REPOSITORY_TERM =
  "github.event.pull_request.head.repo.full_name == github.repository";
export const PULL_REQUEST_EVENT_TERM = "github.event_name == 'pull_request'";

/** Shapes one parsed YAML document (the caller parses; Bun's parser is only typed in tests). */
export function toParsedWorkflow(file: string, doc: unknown): ParsedWorkflow {
  if (!isRecord(doc)) throw new Error(`${file} is not a mapping`);
  const jobs: Record<string, Record<string, unknown>> = {};
  const raw = doc["jobs"];
  if (isRecord(raw)) for (const [id, job] of Object.entries(raw)) if (isRecord(job)) jobs[id] = job;
  return { file, doc, jobs };
}

const CREDENTIAL_NAME = /CLOUDFLARE_/u;
// An expression that reads the secrets context: secrets.X, secrets['X'], toJSON(secrets).
// Lazy, so an expression holding `}` (`format('{0}', secrets.X)`) is still one match.
const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/gu;

/** The inner text of every `${{ ... }}` expression in a value. */
function expressionsOf(value: unknown): string[] {
  return [...JSON.stringify(value ?? null).matchAll(EXPRESSION)].map((match) => match[1] ?? "");
}

function holdsCredential(value: unknown): boolean {
  if (value === undefined) return false;
  return (
    CREDENTIAL_NAME.test(JSON.stringify(value)) ||
    expressionsOf(value).some((inner) => /\bsecrets\b/iu.test(inner))
  );
}

function localUses(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("./") ? value : undefined;
}

function stepsOf(container: Record<string, unknown>): Record<string, unknown>[] {
  const steps = container["steps"];
  return Array.isArray(steps) ? (steps as unknown[]).filter(isRecord) : [];
}

function triggersOf(doc: Record<string, unknown>): string[] {
  const triggers = doc["on"];
  if (typeof triggers === "string") return [triggers];
  if (Array.isArray(triggers)) return (triggers as unknown[]).map(String);
  return isRecord(triggers) ? Object.keys(triggers) : [];
}

function onPullRequest(doc: Record<string, unknown>): boolean {
  return triggersOf(doc).includes("pull_request");
}

/**
 * Structural test for "this job can see a credential": a Cloudflare name, any read of the secrets
 * context, workflow or job `env` holding either, a GitHub `environment:`, `secrets:` (including
 * `secrets: inherit`), a local reusable workflow or composite action (`uses: ./...`), a job in a
 * `workflow_call` workflow (it can be handed secrets by any caller), or a job with `id-token: write` (it can mint
 * an OIDC token and exchange it for a cloud credential, planning#299).
 */
export function isCredentialed(workflow: ParsedWorkflow, job: Record<string, unknown>): boolean {
  if (holdsCredential(workflow.doc["env"])) return true;
  if (holdsCredential(job)) return true;
  if (isRecord(job["permissions"]) && job["permissions"]["id-token"] === "write") return true;
  if (job["environment"] !== undefined || job["secrets"] !== undefined) return true;
  if (triggersOf(workflow.doc).includes("workflow_call")) return true;
  if (localUses(job["uses"]) !== undefined) return true;
  return stepsOf(job).some((step) => localUses(step["uses"]) !== undefined);
}

/** Reports what is wrong with one step; `here` names it. */
type StepRule = (
  step: Record<string, unknown>,
  uses: string,
  here: string,
  found: string[],
) => void;

const cacheStepRule: StepRule = (step, uses, here, found) => {
  if (uses.startsWith("actions/cache")) found.push(`${here}: restores a cache`);
  if (uses.startsWith("actions/download-artifact"))
    found.push(`${here}: downloads a shared artifact`);
  if (uses.startsWith("jdx/mise-action")) {
    const inputs = isRecord(step["with"]) ? step["with"] : {};
    if (inputs["cache"] !== false) found.push(`${here}: mise-action without cache: false`);
  }
};

function scanSteps(
  steps: Record<string, unknown>[],
  where: string,
  readAction: ReadAction,
  seen: Set<string>,
  found: string[],
  rule: StepRule = cacheStepRule,
): void {
  for (const step of steps) {
    const uses = typeof step["uses"] === "string" ? step["uses"] : "";
    const name = typeof step["name"] === "string" ? step["name"] : uses;
    const here = `${where} step ${name}`;
    rule(step, uses, here, found);
    const local = localUses(uses);
    if (local === undefined || /\.ya?ml$/u.test(local) || seen.has(local)) continue;
    seen.add(local);
    const action = readAction(local);
    if (!isRecord(action) || !isRecord(action["runs"])) {
      found.push(`${here}: local action ${local} cannot be read`);
      continue;
    }
    scanSteps(stepsOf(action["runs"]), `${here} (action ${local})`, readAction, seen, found, rule);
  }
}

/**
 * Credentialed jobs must not restore any cache or shared artifact: no `actions/cache` step (which also covers
 * `actions/cache/restore`), no `actions/download-artifact` step, and every `jdx/mise-action` step sets
 * `cache: false`, including inside local composite actions. mise-action warns against restoring caches
 * in jobs that hold credentials, and `bunx wrangler` runs node_modules code with the token in its
 * environment. Other cache mechanisms (for example a setup action's own `cache` input) are not enforced.
 */
export function credentialedCacheViolations(
  workflows: ParsedWorkflow[],
  readAction: ReadAction = () => null,
): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!isCredentialed(workflow, job)) continue;
      scanSteps(stepsOf(job), `${workflow.file} job ${id}`, readAction, new Set(), found);
    }
  }
  return found;
}

function stringOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function miseSteps(job: Record<string, unknown>): Record<string, unknown>[] {
  return stepsOf(job).filter(
    (step) => typeof step["uses"] === "string" && step["uses"].startsWith("jdx/mise-action"),
  );
}

/**
 * An uncredentialed job must leave mise-action's own cache on (METRO-97). The action restores the mise binary
 * and the installed tools from GitHub's cache and saves them once after a miss, before any later step runs;
 * a warm job then never downloads from github.com releases, which answered HTTP 504 in hosted runs.
 * `cache: false` made Changes and Reviewer record download on every run.
 */
export function uncredentialedMiseCacheViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (isCredentialed(workflow, job)) continue;
      for (const step of miseSteps(job)) {
        const inputs = isRecord(step["with"]) ? step["with"] : {};
        if (inputs["cache"] === false || inputs["cache"] === "false")
          found.push(
            `${workflow.file} job ${id} step ${String(step["name"])}: mise-action disables its cache`,
          );
      }
    }
  return found;
}

/** The longest a pause between install attempts, and an attempt itself, may take in a credentialed job. */
export const MISE_RETRY_MAX_SLEEP_SECONDS = 120;
export const MISE_RETRY_MAX_ATTEMPT_MINUTES = 5;
/** Time the rest of the job (bootstrap, build, deploy, smoke) keeps after the longest possible retry chain. */
export const MISE_RETRY_JOB_MARGIN_SECONDS = 180;

/**
 * A credentialed job installs mise without a cache, so a GitHub release 504 would fail it. Its mise-action steps
 * are therefore a bounded retry chain (METRO-97): at least two attempts, each with a step `timeout-minutes` of
 * at most MISE_RETRY_MAX_ATTEMPT_MINUTES, every attempt but the last `continue-on-error: true`, the last one
 * not (it fails the job), every later attempt gated on `steps.<previous id>.outcome == 'failure'`, and a
 * `sleep N` run step (N at most MISE_RETRY_MAX_SLEEP_SECONDS) directly before each later attempt, gated the same
 * way. Gates must be exactly that expression (no `||`, no added term), attempt ids unique, and the attempt limits
 * plus the pauses plus MISE_RETRY_JOB_MARGIN_SECONDS must fit inside the job's `timeout-minutes`.
 * No cache or artifact step is involved, so the credentialed cache rule still holds. The rule applies to every
 * credentialed job in every workflow passed in (METRO-99: the release, cleanup, token-check and production
 * workflows too); the first attempt has no `if`, and later attempts repeat its `uses` pin and `with` inputs.
 */
export function credentialedMiseRetryViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!isCredentialed(workflow, job)) continue;
      const steps = stepsOf(job);
      const attempts = miseSteps(job);
      if (attempts.length === 0) continue;
      const where = `${workflow.file} job ${id}`;
      if (attempts.length < 2) found.push(`${where}: mise install has no retry attempt`);
      let attemptSeconds = 0;
      let pauses = 0;
      attempts.forEach((step, index) => {
        const here = `${where} step ${String(step["name"])}`;
        const limit = step["timeout-minutes"];
        if (typeof limit === "number") attemptSeconds += limit * 60;
        if (typeof limit !== "number" || !(limit > 0) || limit > MISE_RETRY_MAX_ATTEMPT_MINUTES)
          found.push(
            `${here}: needs timeout-minutes between 1 and ${MISE_RETRY_MAX_ATTEMPT_MINUTES}`,
          );
        const last = index === attempts.length - 1;
        if (last === (step["continue-on-error"] === true))
          found.push(
            last
              ? `${here}: the last attempt must not continue on error`
              : `${here}: an earlier attempt must set continue-on-error: true`,
          );
        if (index === 0) return;
        const previous = attempts[index - 1];
        const gate = `steps.${String(previous?.["id"])}.outcome == 'failure'`;
        // Exactly the gate: conjunction() rejects any `||`, and equality rejects an added `&&` term.
        const gated = (candidate: Record<string, unknown> | undefined) =>
          typeof previous?.["id"] === "string" &&
          JSON.stringify(conjunction(candidate?.["if"])) === JSON.stringify([gate]);
        if (!gated(step)) found.push(`${here}: must run only when ${gate}`);
        const before = steps[steps.indexOf(step) - 1];
        const sleep = /^\s*sleep (\d+)\s*$/u.exec(stringOf(before?.["run"]));
        if (sleep === null || Number(sleep[1]) > MISE_RETRY_MAX_SLEEP_SECONDS)
          found.push(
            `${here}: needs a "sleep N" step (N <= ${MISE_RETRY_MAX_SLEEP_SECONDS}) directly before it`,
          );
        else {
          pauses += Number(sleep[1]);
          if (!gated(before)) found.push(`${here}: its sleep step must run only when ${gate}`);
        }
      });
      // Attempts are copies: the same pinned action and inputs, and the first one always runs.
      const [first] = attempts;
      if (first?.["if"] !== undefined)
        found.push(`${where}: the first mise attempt must not have an if`);
      for (const step of attempts.slice(1))
        if (
          step["uses"] !== first?.["uses"] ||
          JSON.stringify(step["with"]) !== JSON.stringify(first?.["with"])
        )
          found.push(
            `${where} step ${String(step["name"])}: differs from the first attempt in uses or with`,
          );
      const ids = attempts.map((step) => step["id"]);
      if (new Set(ids).size !== ids.length) found.push(`${where}: mise attempt ids are not unique`);
      const budget = attemptSeconds + pauses + MISE_RETRY_JOB_MARGIN_SECONDS;
      const jobLimit = job["timeout-minutes"];
      if (typeof jobLimit !== "number" || budget >= jobLimit * 60)
        found.push(
          `${where}: retry chain ${attemptSeconds + pauses} s plus ${MISE_RETRY_JOB_MARGIN_SECONDS} s margin does not fit in timeout-minutes ${JSON.stringify(jobLimit)}`,
        );
    }
  return found;
}

/** Splits an `if` into its top-level AND terms, or undefined when it contains `||` (any OR can bypass a term). */
export function conjunction(condition: unknown): string[] | undefined {
  if (typeof condition !== "string") return undefined;
  const text = condition
    .trim()
    .replace(/^\$\{\{/u, "")
    .replace(/\}\}$/u, "")
    .trim();
  if (text === "" || text.includes("||")) return undefined;
  return text.split("&&").map((term) => term.trim());
}

/**
 * Credentialed jobs in a pull request workflow must AND together: the same-repository check, the pull request
 * event check when the workflow has other triggers, and every bot exclusion (actor and pull request author by
 * login suffix and by account type). A top-level `||` fails, so a term cannot be bypassed.
 */
export function botExclusionViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    if (!onPullRequest(workflow.doc)) continue;
    const otherTriggers = triggersOf(workflow.doc).some((trigger) => trigger !== "pull_request");
    const required: string[] = [...BOT_TERMS, SAME_REPOSITORY_TERM];
    if (otherTriggers) required.push(PULL_REQUEST_EVENT_TERM);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!isCredentialed(workflow, job)) continue;
      const terms = conjunction(job["if"]);
      if (terms === undefined) {
        found.push(`${workflow.file} job ${id}: if is missing or contains ||`);
        continue;
      }
      for (const term of required)
        if (!terms.includes(term)) found.push(`${workflow.file} job ${id}: if lacks ${term}`);
    }
  }
  return found;
}

function cancelValue(concurrency: unknown): unknown {
  return isRecord(concurrency) ? concurrency["cancel-in-progress"] : undefined;
}

/**
 * Every concurrency group (workflow or job level) may cancel in progress only for pull requests: the value is
 * absent, false or exactly the pull-request expression. A credentialed job's own group, and the group of a
 * credentialed workflow that is not triggered by pull requests (deploy, release, token check), must never
 * cancel at all.
 */
export function concurrencyViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  const check = (where: string, concurrency: unknown, never: boolean) => {
    const cancel = cancelValue(concurrency);
    if (cancel === undefined || cancel === false) return;
    if (never) found.push(`${where}: credentialed work must never cancel in progress`);
    else if (cancel !== PULL_REQUEST_ONLY_CANCEL)
      found.push(`${where}: cancel-in-progress is ${JSON.stringify(cancel)}`);
  };
  for (const workflow of workflows) {
    const { file, doc, jobs } = workflow;
    const credentialedJobs = Object.entries(jobs).filter(([, job]) =>
      isCredentialed(workflow, job),
    );
    check(
      `${file} workflow`,
      doc["concurrency"],
      !onPullRequest(doc) && credentialedJobs.length > 0,
    );
    for (const [id, job] of Object.entries(jobs))
      check(`${file} job ${id}`, job["concurrency"], isCredentialed(workflow, job));
  }
  return found;
}

/** A step command that installs Playwright browsers: the CI script (planning#209) or a direct `playwright install`. */
export function runsBrowserInstall(run: unknown): run is string {
  return (
    typeof run === "string" && /\bplaywright\s+install\b|\binstall-playwright\.ts\b/u.test(run)
  );
}

/** The longest a browser install step may run (METRO-90): normal installs take under two minutes. */
export const BROWSER_INSTALL_MAX_MINUTES = 10;

/**
 * Every step that runs `playwright install` (any amount of whitespace between the words) must set its own
 * `timeout-minutes` (a positive number, at most BROWSER_INSTALL_MAX_MINUTES). The install fetches system
 * packages from a mirror and stalled for 13 to 20 minutes in hosted runs (METRO-90 evidence); without a step
 * limit only the job limit ended it.
 */
export function browserInstallTimeoutViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const step of stepsOf(job)) {
        const run = step["run"];
        if (!runsBrowserInstall(run)) continue;
        const name = typeof step["name"] === "string" ? step["name"] : run;
        const limit = step["timeout-minutes"];
        const where = `${workflow.file} job ${id} step ${name}`;
        if (typeof limit !== "number" || !(limit > 0) || limit > BROWSER_INSTALL_MAX_MINUTES)
          found.push(
            `${where}: needs timeout-minutes between 1 and ${BROWSER_INSTALL_MAX_MINUTES}, found ${JSON.stringify(limit)}`,
          );
      }
    }
  }
  return found;
}

/**
 * Seconds the browser install can take in the worst case: the budget of `scripts/ci/install-playwright.ts`
 * (every attempt running to its limit, pauses and recovery included), or undefined for any other install command,
 * which has no bounded retry (planning#209).
 */
export function installBudgetSeconds(run: string): number | undefined {
  return /\binstall-playwright\.ts\b/u.test(run) ? INSTALL_BUDGET_SECONDS : undefined;
}

/**
 * The install step's retry budget must fit inside its own `timeout-minutes`, or the step limit would cut the
 * retry that the loop promises. The install runs as a script, so a shell without pipefail is no concern.
 */
export function installBudgetViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    for (const [id, job] of Object.entries(workflow.jobs)) {
      for (const step of stepsOf(job)) {
        const run = step["run"];
        if (!runsBrowserInstall(run)) continue;
        const budget = installBudgetSeconds(run);
        const limit = step["timeout-minutes"];
        const where = `${workflow.file} job ${id} step ${String(step["name"])}`;
        if (budget === undefined) found.push(`${where}: no bounded retry loop`);
        else if (typeof limit !== "number" || budget >= limit * 60)
          found.push(
            `${where}: retry budget ${budget} s does not fit in timeout-minutes ${JSON.stringify(limit)}`,
          );
      }
    }
  }
  return found;
}

/**
 * planning#222: a cache hit installs cached `.deb` files as local files, without apt's signed-index check, so only apt
 * and the Playwright download may write what a later run restores. In every job, each `actions/cache/save` step comes
 * before the first step that runs `bun run bootstrap` (the repository's first script and the full dependency install),
 * and a job that saves a cache must run bootstrap at all, so the order cannot pass by dropping it.
 */
export function cacheSaveOrderViolations(workflow: ParsedWorkflow): string[] {
  const found: string[] = [];
  for (const [id, job] of Object.entries(workflow.jobs)) {
    const steps = stepsOf(job);
    const saves = steps.flatMap((step, index) =>
      typeof step["uses"] === "string" && step["uses"].startsWith("actions/cache/save@")
        ? [index]
        : [],
    );
    if (saves.length === 0) continue;
    const bootstrap = steps.findIndex(
      (step) => typeof step["run"] === "string" && step["run"].includes("bun run bootstrap"),
    );
    if (bootstrap === -1)
      found.push(`${workflow.file} job ${id}: saves a cache but never runs bun run bootstrap`);
    else
      for (const index of saves)
        if (index > bootstrap)
          found.push(
            `${workflow.file} job ${id} step ${String(steps[index]?.["name"])}: saves a cache after bun run bootstrap`,
          );
  }
  return found;
}

/** Playwright project names declared in `playwright.config.ts` (`{ name: "chromium", ... }` entries). */
export function playwrightProjects(configText: string): string[] {
  return [...configText.matchAll(/\{\s*name:\s*"([^"]+)"/gu)].map((match) => match[1] ?? "");
}

/** The Playwright project of the lab web-vitals spec (METRO-128): its own invocation, never a smoke shard. */
export const VITALS_LAB_PROJECT = "vitals-lab";

/** The browser each Playwright project needs installed. */
export const PROJECT_BROWSER: Readonly<Record<string, string>> = {
  chromium: "chromium",
  "mobile-chrome": "chromium",
  firefox: "firefox",
  webkit: "webkit",
};

/**
 * planning#292: the smoke install and cache steps derive the browser from `matrix.project`, so the matrix holds only
 * project and shard and GitHub's appended job name reads `Smoke (firefox, 1/4)`. `smokeBrowser` mirrors it; a test
 * checks it against PROJECT_BROWSER.
 */
export const SMOKE_BROWSERS =
  "${{ matrix.project == 'mobile-chrome' && 'chromium' || matrix.project }}";

export function smokeBrowser(project: string): string {
  return project === "mobile-chrome" ? "chromium" : project;
}

function matrixEntries(workflow: ParsedWorkflow): Record<string, unknown>[] {
  const strategy = workflow.jobs["smoke"]?.["strategy"];
  const matrix = isRecord(strategy) ? strategy["matrix"] : undefined;
  const include = isRecord(matrix) ? matrix["include"] : undefined;
  return Array.isArray(include) ? (include as unknown[]).filter(isRecord) : [];
}

/**
 * The Playwright shards each project runs as (METRO-168): the `build` job's `--project=` with its `matrix.shard`
 * list, then every `smoke` matrix entry's project and shard. A job without a shard list yields `undefined`.
 */
export function smokeShards(workflow: ParsedWorkflow): Map<string, unknown[]> {
  const shards = new Map<string, unknown[]>();
  const add = (project: string, shard: unknown) =>
    shards.set(project, [...(shards.get(project) ?? []), shard]);
  const build = workflow.jobs["build"] ?? {};
  const strategy = build["strategy"];
  const matrix = isRecord(strategy) ? strategy["matrix"] : undefined;
  const list = isRecord(matrix) && Array.isArray(matrix["shard"]) ? matrix["shard"] : [undefined];
  for (const step of stepsOf(build)) {
    const run = typeof step["run"] === "string" ? step["run"] : "";
    for (const match of run.matchAll(/--project=(\S+)/gu))
      for (const shard of list) add(match[1] ?? "", shard);
  }
  for (const entry of matrixEntries(workflow))
    if (typeof entry["project"] === "string") add(entry["project"], entry["shard"]);
  return shards;
}

const SHARD_PATTERN = /^([1-9]\d*)\/([1-9]\d*)$/u;

/** Each project's shards must be exactly 1/N to N/N, once each, so the shards together run every test once. */
function shardSetViolations(file: string, shards: Map<string, unknown[]>): string[] {
  const found: string[] = [];
  for (const [project, list] of shards) {
    const parsed = list.map((shard) =>
      typeof shard === "string" ? SHARD_PATTERN.exec(shard) : null,
    );
    const total = Number(parsed[0]?.[2]);
    if (parsed.some((match) => match === null)) {
      found.push(`${file}: project ${project} has a shard that is not "k/N"`);
      continue;
    }
    const want = Array.from({ length: total }, (_, index) => `${index + 1}/${total}`);
    // Same length and every wanted shard present means each appears exactly once.
    if (list.length !== total || !want.every((shard) => list.includes(shard)))
      found.push(
        `${file}: project ${project} shards ${list.join(", ")} do not cover 1/${total} to ${total}/${total} once each`,
      );
  }
  return found;
}

/** The job's smoke run step passes the matrix shard and keeps `--shuffle`, which prints the seed per shard. */
function shardRunViolations(workflow: ParsedWorkflow, id: string): string[] {
  const run = stepWith(workflow.jobs[id] ?? {}, "bun run smoke");
  const text = String(run?.["run"]);
  const where = `${workflow.file}: job ${id} smoke run step`;
  const found: string[] = [];
  if (!/--shuffle(?:\s|$)/u.test(text)) found.push(`${where} does not pass --shuffle`);
  if (!/--shard="\$SHARD"(?:\s|$)/u.test(text))
    found.push(`${where} does not pass --shard="$SHARD"`);
  if (envOf(run, "SHARD") !== "${{ matrix.shard }}")
    found.push(`${where} SHARD is not the matrix shard`);
  return found;
}

/**
 * METRO-128: the lab web-vitals spec measures LCP, so it runs alone and exactly once per CI run: one step that runs
 * `--vitals-lab`, in the `build` (Chromium) job right after its smoke step, limited to one shard that the matrix
 * lists once. `!cancelled()` runs it after a failed smoke step (a project dependency would be skipped); a failure
 * of the step fails `build`, so `Quality gates` fails. The step passes no project, shard or worker count.
 */
export function vitalsLabViolations(workflow: ParsedWorkflow, configText: string): string[] {
  const where = `${workflow.file}: the web-vitals lab step`;
  const found: string[] = [];
  if (!playwrightProjects(configText).includes(VITALS_LAB_PROJECT))
    found.push(`${workflow.file}: the Playwright config has no ${VITALS_LAB_PROJECT} project`);
  const steps = Object.entries(workflow.jobs).flatMap(([id, job]) =>
    stepsOf(job)
      .filter((step) => typeof step["run"] === "string" && step["run"].includes("--vitals-lab"))
      .map((step) => ({ id, step })),
  );
  const [lab] = steps;
  if (steps.length !== 1 || lab === undefined)
    return [...found, `${where} must appear exactly once, found ${steps.length}`];
  if (lab.id !== "build") found.push(`${where} is in job ${lab.id}, not build`);
  // Exactly this `if`: any other shape (`||`, a trailing `&& false`, `always()`) could run it everywhere or never.
  const shard = /^\$\{\{ !cancelled\(\) && matrix\.shard == '([^']+)' \}\}$/u.exec(
    typeof lab.step["if"] === "string" ? lab.step["if"] : "",
  )?.[1];
  const build = workflow.jobs["build"]?.["strategy"];
  const matrix = isRecord(build) ? build["matrix"] : undefined;
  const list = isRecord(matrix) && Array.isArray(matrix["shard"]) ? matrix["shard"] : [];
  if (shard === undefined)
    found.push(`${where} must have if: \${{ !cancelled() && matrix.shard == '<shard>' }}`);
  else if (list.filter((entry) => entry === shard).length !== 1)
    found.push(`${where} names shard ${shard}, which is not in the build matrix exactly once`);
  if (!/^bun run smoke(?:\s|$)/u.test(String(lab.step["run"])))
    found.push(`${where} must run bun run smoke`);
  if (/[;&|<>`$\n]/u.test(String(lab.step["run"])))
    found.push(`${where} must be one plain command (no ||, &&, ;, |, &, redirect or substitution)`);
  if (/--(?:project|shard|workers)\b/u.test(String(lab.step["run"])))
    found.push(`${where} must not pass --project, --shard or --workers`);
  if (lab.step["continue-on-error"] !== undefined && lab.step["continue-on-error"] !== false)
    found.push(`${where} must not continue on error`);
  if (lab.id === "build") {
    const buildSteps = stepsOf(workflow.jobs["build"] ?? {});
    const smoke = buildSteps.findIndex(
      (step) => step !== lab.step && String(step["run"]).includes("bun run smoke"),
    );
    if (smoke === -1 || smoke > buildSteps.indexOf(lab.step))
      found.push(`${where} does not run after the Chromium smoke step`);
  }
  return found;
}

/**
 * planning#203, planning#212: the `smoke` matrix (Firefox, WebKit, mobile-chrome) is on for every event but a pull
 * request, and on a pull request exactly when `changes` reports `web` as "true" (the web app, e2e, packages or the
 * web dependencies changed). A web pull request therefore cannot skip it. planning#260: the condition reads `web`
 * alone, because `changes` reports "true" for every event but a pull request or an integration-branch push.
 */
export const BROWSER_TIER_IF =
  "${{ needs.changes.outputs.docs_only != 'true' && needs.changes.outputs.web == 'true' }}";

/** The `changes` job output `web` that `BROWSER_TIER_IF` reads. */
export const WEB_OUTPUT = "${{ steps.docs.outputs.web }}";

function stringValues(value: unknown): string[] {
  return isRecord(value)
    ? Object.values(value).filter((entry): entry is string => typeof entry === "string")
    : [];
}

/**
 * planning#203: a pull request runs Chromium only (the `build` job); the other browsers run in the `smoke` matrix on
 * push and `workflow_dispatch`. planning#212: and on a pull request whose `changes` job reports `web` as "true". The
 * matrix job has exactly `BROWSER_TIER_IF`, the `changes` job outputs `web`, the workflow still has all three
 * triggers, and no other job runs a non-Chromium Playwright project or installs another browser. `Quality gates`
 * (`ci-results.ts`) fails a skipped `smoke` on any event but `pull_request` and an integration-branch `push`, and on
 * those unless `web` is "false"; the projects and shards stay checked by `smokeProjectViolations`.
 */
export function browserTierViolations(workflow: ParsedWorkflow): string[] {
  const found: string[] = [];
  const triggers = triggersOf(workflow.doc);
  for (const trigger of ["pull_request", "push", "workflow_dispatch"])
    if (!triggers.includes(trigger))
      found.push(`${workflow.file}: the workflow does not run on ${trigger}`);
  if (workflow.jobs["smoke"]?.["if"] !== BROWSER_TIER_IF)
    found.push(`${workflow.file}: job smoke must have if: ${BROWSER_TIER_IF}`);
  const outputs = workflow.jobs["changes"]?.["outputs"];
  if (!isRecord(outputs) || outputs["web"] !== WEB_OUTPUT)
    found.push(`${workflow.file}: job changes must output web: ${WEB_OUTPUT}`);
  for (const [id, job] of Object.entries(workflow.jobs)) {
    if (id === "smoke") continue;
    for (const step of stepsOf(job)) {
      const run = typeof step["run"] === "string" ? step["run"] : "";
      // Every string a step passes (run, env, with), so a project set through an env value is seen too.
      const text = [run, ...stringValues(step["env"]), ...stringValues(step["with"])].join("\n");
      const where = `${workflow.file}: job ${id} step ${String(step["name"])}`;
      if (
        [...text.matchAll(/--project(?:=|\s+)["']?([^\s"']+)/gu)].some((m) => m[1] !== "chromium")
      )
        found.push(`${where} runs a non-Chromium Playwright project`);
      // The CI script takes the browser set as its argument, usually "$BROWSERS" from the step env.
      if (
        (/playwright\s+install\b/u.test(run) || /\binstall-playwright\.ts\b/u.test(run)) &&
        /\b(?:firefox|webkit)\b/u.test(text)
      )
        found.push(`${where} installs a non-Chromium browser`);
    }
  }
  return found;
}

/** Jobs allowed to keep checkout credentials, keyed `file/job` with a one-line reason (planning#205: none). */
export const CHECKOUT_CREDENTIAL_ALLOWLIST: Readonly<Record<string, string>> = {};

const checkoutStepRule: StepRule = (step, uses, here, found) => {
  if (!uses.toLowerCase().startsWith("actions/checkout@")) return;
  const inputs = isRecord(step["with"]) ? step["with"] : {};
  if (inputs["persist-credentials"] !== false)
    found.push(`${here}: actions/checkout must set persist-credentials: false`);
};

/**
 * planning#205: every `actions/checkout` step of every job in every workflow sets `with.persist-credentials` to the
 * boolean `false` (a string or an expression fails, so the value cannot be anything but a literal). A job on the
 * allowlist is skipped. Checkouts inside local composite actions (`uses: ./path`, read through `readAction`, an
 * unreadable one is reported) are scanned the same way as the credentialed cache rule does. The action name is
 * matched in lower case, as GitHub resolves it.
 */
export function checkoutCredentialViolations(
  workflows: ParsedWorkflow[],
  readAction: ReadAction,
  allowlist: Readonly<Record<string, string>> = CHECKOUT_CREDENTIAL_ALLOWLIST,
): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (`${workflow.file}/${id}` in allowlist) continue;
      scanSteps(
        stepsOf(job),
        `${workflow.file} job ${id}`,
        readAction,
        new Set(),
        found,
        checkoutStepRule,
      );
    }
  return found;
}

/**
 * Jobs that may hold `checks: write` or `statuses: write`, keyed `file/job` (planning#211, planning#256): they set the
 * "Reviewer record" commit status pending and then to the result.
 */
export const CHECKS_WRITE_ALLOWLIST: readonly string[] = [
  "reviewer-record.yml/start",
  "reviewer-record.yml/finish",
];

/** Allowlisted jobs whose run step may hold nothing but `gh api` calls (planning#217); `finish` needs shell logic. */
export const GH_API_ONLY_JOBS: readonly string[] = ["reviewer-record.yml/start"];

/** Either scope can make a required check pass: a check run or a commit status of the same name. */
function grantsChecksWrite(permissions: unknown): boolean {
  return (
    permissions === "write-all" ||
    (isRecord(permissions) &&
      (permissions["checks"] === "write" || permissions["statuses"] === "write"))
  );
}

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

/**
 * What is wrong with one `gh api ...` call: a backslash, backtick, `;`, `$(` or expression anywhere, an odd number of
 * `"` or `'` (an escaped or multi-line quote), or a shell operator outside quotes (quoted text is data).
 */
function ghApiCallProblem(call: string): string | undefined {
  if (!call.startsWith("gh api ")) return "is not a gh api call";
  if (/[\\`;]|\$\(|\$\{\{/u.test(call)) return "has a backslash, backtick, ;, $( or an expression";
  if (count(call, '"') % 2 === 1 || count(call, "'") % 2 === 1) return "has an unbalanced quote";
  const bare = call.replaceAll(/'[^']*'|"[^"]*"/gu, "");
  return /[&|<>(){}]/u.test(bare) ? "has a shell operator outside quotes" : undefined;
}

/**
 * planning#217: a run step of a `GH_API_ONLY_JOBS` job has only these line shapes, so several `gh api` calls can
 * share one step and nothing else can run, and everything else fails:
 * - `gh api ...`, optionally ending in `>> "$GITHUB_OUTPUT"`;
 * - `IDS="$(gh api ...)"` on its own line (errexit fails the step when the listing fails; inside a `for` word
 *   list it would be hidden), then `for ID in $IDS; do` and `done`.
 * Each `gh api` call is checked by `ghApiCallProblem`.
 */
export function ghApiOnlyProblems(run: string): string[] {
  const found: string[] = [];
  for (const raw of run.split("\n")) {
    const line = raw.trim();
    if (line === "" || line === "done" || line === "for ID in $IDS; do") continue;
    const call = /^IDS="\$\((gh api .*)\)"$/u.exec(line)?.[1];
    const problem = ghApiCallProblem(call ?? line.replace(/ >> "\$GITHUB_OUTPUT"$/u, ""));
    if (problem !== undefined) found.push(`${JSON.stringify(line)} ${problem}`);
  }
  return found;
}

/**
 * planning#211: no job that checks out code or runs a third-party action may hold `checks: write` or
 * `statuses: write` (a check run or a commit status can make a required check pass). Only the allowlisted jobs may hold it, never the workflow level, and an
 * allowlisted job has only `run` steps that call `gh api`: no `uses`, so no checkout and no action, and no
 * reusable workflow. `write-all` counts as a grant.
 */
export function checksWriteViolations(
  workflows: ParsedWorkflow[],
  allowlist: readonly string[] = CHECKS_WRITE_ALLOWLIST,
): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    if (grantsChecksWrite(workflow.doc["permissions"]))
      found.push(`${workflow.file}: the workflow level grants checks or statuses: write`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const key = `${workflow.file}/${id}`;
      if (!allowlist.includes(key)) {
        if (grantsChecksWrite(job["permissions"]))
          found.push(`${key}: only ${allowlist.join(" and ")} may hold checks or statuses: write`);
        continue;
      }
      if (job["uses"] !== undefined) found.push(`${key}: must not call a reusable workflow`);
      const steps = stepsOf(job);
      if (steps.length === 0) found.push(`${key}: has no steps`);
      for (const step of steps) {
        const run = step["run"];
        if (step["uses"] !== undefined || typeof run !== "string" || !/\bgh api\b/u.test(run))
          found.push(
            `${key} step ${String(step["name"])}: must be a run step that calls gh api, with no uses`,
          );
        else if (GH_API_ONLY_JOBS.includes(key))
          for (const problem of ghApiOnlyProblems(run))
            found.push(`${key} step ${String(step["name"])}: ${problem}`);
      }
    }
  }
  return found;
}

/**
 * The HTTP method of one `gh api` call: the `--method`/`-X` value in any case, else POST when it sends request fields
 * (`-f`, `-F`, `--field`, `--raw-field`, `--input`), else GET (gh's documented default). gh's flags are
 * case-sensitive, and `-X` counts only as a separate word, so `-xyz` inside a URL or filter is not a method.
 */
function ghApiMethod(call: string): string {
  const explicit = /(?:--method[=\s]+|(?:^|\s)-X\s*)([A-Za-z]+)/u.exec(call)?.[1];
  if (explicit !== undefined) return explicit.toUpperCase();
  return /(?:^|\s)(?:-f|-F|--field|--raw-field|--input)(?:[\s=]|$)/u.test(call) ? "POST" : "GET";
}

/**
 * planning#256: no workflow step writes to a check run with `gh api`. A check run created with GITHUB_TOKEN joins any
 * GitHub Actions check suite on the commit, not its own workflow run's, and a required check then ignores it (GitHub
 * docs, "Troubleshooting required status checks"). It catches `gh api` calls on `check-runs` with any method but
 * GET; other clients (curl, a script, an action) are out of its reach, so `permissionViolations`, which allows
 * `checks: write` to no job, stays the main guard.
 */
export function apiCheckRunViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs))
      for (const step of stepsOf(job)) {
        const run = step["run"];
        if (typeof run !== "string") continue;
        const calls = run
          .replaceAll(/\\\r?\n/gu, " ")
          .split("\n")
          .filter((line) => /\bgh api\b/u.test(line) && line.includes("check-runs"));
        if (calls.some((call) => ghApiMethod(call) !== "GET"))
          found.push(
            `${workflow.file}/${id} step ${String(step["name"])}: must not create or update a check run through the API`,
          );
      }
  return found;
}

const PENDING_STATUS =
  'gh api --method POST "repos/$REPOSITORY/statuses/$HEAD_SHA" -f state=pending';
const POST_STATUS = 'gh api --method POST "repos/$REPOSITORY/statuses/$HEAD_SHA"';
const PR_HEAD = "${{ github.event.pull_request.head.sha }}";
const RUN_URL =
  "${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}";
const TARGET_URL = '-f "target_url=$RUN_URL"';
const READ_OWNER = 'gh api "repos/$REPOSITORY/commits/$HEAD_SHA/statuses';
const OWNER_GUARD = 'if [ "$OWNER_URL" = "$RUN_URL" ]; then';

/**
 * planning#248, planning#256: a job that sets a commit status pending must have a job that sets that same commit's
 * status on every path. The setter and the finisher take the commit only from the pull request head and stamp the
 * status with this run's URL. The finisher needs the setter, runs `always()` once the setter succeeded, has one step
 * that reads the newest status and POSTs only while its `target_url` is this run's URL (a re-run of an older run must
 * not overwrite a newer result), and has no `exit` that could skip the POST.
 */
export function statusFinishViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const setter = stepsOf(job).find(
        (step) => typeof step["run"] === "string" && step["run"].includes(PENDING_STATUS),
      );
      if (setter === undefined) continue;
      const key = `${workflow.file}/${id}`;
      if (!isRecord(setter["env"]) || setter["env"]["HEAD_SHA"] !== PR_HEAD)
        found.push(`${key}: must take HEAD_SHA from ${PR_HEAD}`);
      if (
        !isRecord(setter["env"]) ||
        setter["env"]["RUN_URL"] !== RUN_URL ||
        !String(setter["run"]).includes(TARGET_URL)
      )
        found.push(`${key}: must set target_url to RUN_URL, ${RUN_URL}`);
      const finishers = Object.entries(workflow.jobs).filter(([, other]) =>
        [other["needs"]].flat().includes(id),
      );
      const problems = finishers.map(([finishId, finisher]) => {
        const steps = stepsOf(finisher);
        const [step] = steps;
        const run = typeof step?.["run"] === "string" ? step["run"] : "";
        const env = isRecord(step?.["env"]) ? step["env"] : {};
        if (finisher["if"] !== `\${{ always() && needs.${id}.result == 'success' }}`)
          return `${workflow.file}/${finishId}: must run if: \${{ always() && needs.${id}.result == 'success' }}`;
        if (steps.length !== 1 || env["HEAD_SHA"] !== PR_HEAD || env["RUN_URL"] !== RUN_URL)
          return `${workflow.file}/${finishId}: must have one step with HEAD_SHA from ${PR_HEAD} and RUN_URL from ${RUN_URL}`;
        if (!run.includes(POST_STATUS) || run.includes(PENDING_STATUS) || !run.includes(TARGET_URL))
          return `${workflow.file}/${finishId}: must POST statuses/$HEAD_SHA with the decided state and target_url`;
        const read = run.indexOf(READ_OWNER);
        const guard = run.indexOf(OWNER_GUARD);
        if (read === -1 || guard < read || run.indexOf(POST_STATUS) < guard)
          return `${workflow.file}/${finishId}: must read the newest status and POST only inside ${OWNER_GUARD}`;
        if (/\bexit\b/u.test(run))
          return `${workflow.file}/${finishId}: must not exit before it sets the status`;
        return ""; // A finisher that sets the status on every path.
      });
      if (problems.length === 0) found.push(`${key}: no job sets the status it sets pending`);
      else if (!problems.includes("")) found.push(...problems);
    }
  return found;
}

/**
 * Steps that may read a secret or `github.token`, keyed `file/job/step name`, with the names each may read
 * (planning#214). Adding a step here is a reviewed change; a reader not listed fails `secretViolations`.
 */
export const SECRET_STEPS: Readonly<Record<string, readonly string[]>> = {
  "cloudflare-token-check.yml/check/Verify the token is active and not expiring within 14 days": [
    "CLOUDFLARE_API_TOKEN",
  ],
  "preview-cleanup.yml/cleanup/Require the Cloudflare secrets": ["CLOUDFLARE_API_TOKEN"],
  "preview-cleanup.yml/cleanup/Delete the preview Worker": ["CLOUDFLARE_API_TOKEN"],
  "production-deploy.yml/deploy/Require the Cloudflare credentials": ["CLOUDFLARE_API_TOKEN"],
  "production-deploy.yml/deploy/Verify the Cloudflare token is active and not expiring within 14 days":
    ["CLOUDFLARE_API_TOKEN"],
  "production-deploy.yml/deploy/Build with the default configuration (no CLOUDFLARE_ENV)": [
    "VITE_GOOGLE_MAPS_API_KEY",
  ],
  "production-deploy.yml/deploy/Read the deployment that serves production now": [
    "CLOUDFLARE_API_TOKEN",
  ],
  "production-deploy.yml/deploy/Upload the new version without deploying it": [
    "CLOUDFLARE_API_TOKEN",
  ],
  "production-deploy.yml/deploy/Stage the new version at 0 percent": ["CLOUDFLARE_API_TOKEN"],
  "production-deploy.yml/deploy/Roll the new version out to 100 percent": ["CLOUDFLARE_API_TOKEN"],
  "production-deploy.yml/deploy/Roll back to the previous version": ["CLOUDFLARE_API_TOKEN"],
  // planning#260: reads the last successful push run (`actions: read`) to start a push's changed-file range.
  "quality.yml/changes/Classify the changed files": ["github.token"],
  "quality.yml/preview/Require the Cloudflare secrets": ["CLOUDFLARE_API_TOKEN"],
  "quality.yml/preview/Stop when the pull request is no longer open": ["github.token"],
  "quality.yml/preview/Build the preview environment": ["GOOGLE_MAPS_API_KEY"],
  "quality.yml/preview/Deploy the preview Worker": ["CLOUDFLARE_API_TOKEN"],
  "quality.yml/preview/Count deployments": ["CLOUDFLARE_API_TOKEN"],
  "quality.yml/preview/Exercise rollback on the preview Worker": ["CLOUDFLARE_API_TOKEN"],
  "quality.yml/preview/Redeploy the checked commit after the rollback exercise": [
    "CLOUDFLARE_API_TOKEN",
  ],
  "reviewer-record.yml/start/Set the Reviewer record status pending": ["github.token"],
  "reviewer-record.yml/evaluate/Require a recorded independent reviewer": ["github.token"],
  "reviewer-record.yml/finish/Set the Reviewer record status from the evaluator's decision": [
    "github.token",
  ],
  "tracker-start.yml/start/Mint a planning token from the tracker App": ["TRACKER_APP_PRIVATE_KEY"],
  "tracker-sync.yml/sync/Mint a planning token from the tracker App": ["TRACKER_APP_PRIVATE_KEY"],
};

/** The GitHub environment each job may use, keyed `file/job`; every other job uses none (planning#214). */
export const JOB_ENVIRONMENTS: Readonly<Record<string, string>> = {
  "cloudflare-token-check.yml/check": "preview",
  "preview-cleanup.yml/cleanup": "preview",
  "production-deploy.yml/deploy": "production",
  "quality.yml/preview": "preview",
};

/**
 * Exact prose that names the word "secrets" or "github" without reading it, removed from a step's text before the
 * scan, keyed by step name, each with its reason (planning#214).
 */
export const SECRET_PROSE: Readonly<
  Record<string, { readonly text: readonly string[]; readonly reason: string }>
> = {
  "Require the Cloudflare secrets": {
    text: ["Require the Cloudflare secrets", "preview.ts secrets"],
    reason: "the step name and the `secrets` subcommand of preview.ts, not the secrets context",
  },
  "Require the Cloudflare credentials": {
    text: ["the GitHub environment production"],
    reason: "the error message names the GitHub environment, not the github context",
  },
  "Scan full Git history for secrets": {
    text: ["Scan full Git history for secrets"],
    reason: "the step name of the history secret scan",
  },
};

const SECRETS_WORD = /\bsecrets\b/iu;
// `github` not followed by `.` and a property other than `token`, or by `/` or `-` (action names such as
// github/codeql-action and create-github-app-token; neither character can follow `github` in an expression).
const GITHUB_READ = /\bgithub\b(?!\s*(?:\.\s*(?!token\b)[a-z_]|[/-]))/iu;
const NAMED_SECRET = /\bsecrets\s*(?:\.\s*(\w+)|\[\s*['"](\w+)['"]\s*\])/giu;

/**
 * What a text reads, failing closed: each named secret (upper case), "secrets" for any other mention of the word,
 * and "github.token" for any `github` that is not a plain property such as `github.sha`. No expression is parsed.
 */
function textReads(text: string): Set<string> {
  const reads = new Set<string>();
  for (const match of text.matchAll(NAMED_SECRET))
    reads.add((match[1] ?? match[2] ?? "").toUpperCase());
  if (SECRETS_WORD.test(text.replaceAll(NAMED_SECRET, ""))) reads.add("secrets");
  if (GITHUB_READ.test(text)) reads.add("github.token");
  return reads;
}

function stepText(step: Record<string, unknown>): string {
  let text = JSON.stringify(step);
  for (const prose of SECRET_PROSE[String(step["name"])]?.text ?? [])
    text = text.replaceAll(prose, "");
  return text;
}

/** Flags any read inside a local composite action, its input defaults and the actions it calls, once each. */
function compositeReads(
  uses: string,
  where: string,
  readAction: ReadAction,
  seen: Set<string>,
  found: string[],
): void {
  if (/\.ya?ml$/u.test(uses) || seen.has(uses)) return;
  seen.add(uses);
  const action = readAction(uses);
  if (!isRecord(action) || !isRecord(action["runs"])) {
    found.push(`${where}: local action ${uses} cannot be read`);
    return;
  }
  const here = `${where} (action ${uses})`;
  if (textReads(JSON.stringify(action["inputs"] ?? null)).size > 0)
    found.push(`${here}: an input default reads a secret`);
  for (const step of stepsOf(action["runs"])) {
    if (textReads(stepText(step)).size > 0)
      found.push(`${here} step ${String(step["name"])}: a local action reads a secret`);
    const local = localUses(step["uses"]);
    if (local !== undefined)
      compositeReads(local, `${here} step ${String(step["name"])}`, readAction, seen, found);
  }
}

/**
 * planning#214, fail closed: any mention of `secrets` (any case) or a `github` read other than a plain property is a
 * read. Reads may happen only in a step listed in `steps`, only of the names listed for it, and only in its `env` or
 * `with`; a listed name the step no longer reads is stale. Workflow level, job level (and `secrets:` on a job) and
 * local composite actions (their steps and input defaults, nested, cycles once) read nothing. Each job's GitHub
 * environment is exactly the one in `environments`, or none. A reading step has a unique name, and an entry of
 * `steps` for a workflow passed in that matches no reading step is stale.
 */
export function secretViolations(
  workflows: ParsedWorkflow[],
  readAction: ReadAction,
  steps: Readonly<Record<string, readonly string[]>> = SECRET_STEPS,
  environments: Readonly<Record<string, string>> = JOB_ENVIRONMENTS,
): string[] {
  const found: string[] = [];
  const readers = new Set<string>();
  for (const workflow of workflows) {
    const { jobs: _jobs, ...top } = workflow.doc;
    if (textReads(JSON.stringify(top)).size > 0)
      found.push(`${workflow.file}: reads a secret at workflow level`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const key = `${workflow.file}/${id}`;
      const { steps: _steps, ...rest } = job;
      if (job["secrets"] !== undefined || textReads(JSON.stringify(rest)).size > 0)
        found.push(`${key}: reads a secret at job level`);
      const raw = job["environment"];
      const environment = isRecord(raw) ? raw["name"] : raw;
      if (environment !== environments[key])
        found.push(
          `${key}: environment ${String(environment)} is not ${String(environments[key])}`,
        );
      for (const step of stepsOf(job)) {
        const name = step["name"];
        const here = `${key}/${String(name)}`;
        const { env: _env, with: _with, ...other } = step;
        if (textReads(stepText(other)).size > 0)
          found.push(`${here}: reads a secret outside env or with`);
        const local = localUses(step["uses"]);
        if (local !== undefined)
          compositeReads(local, `${key} step ${String(name)}`, readAction, new Set(), found);
        const reads = textReads(stepText(step));
        if (reads.size === 0) continue;
        if (typeof name !== "string" || name === "")
          found.push(`${key}: a step that reads a secret has no name`);
        else if (readers.has(here))
          found.push(`${here}: two steps that read a secret share this name`);
        readers.add(here);
        const allowed = steps[here] ?? [];
        for (const read of reads)
          if (!allowed.includes(read)) found.push(`${here}: may not read ${read}`);
        for (const listed of allowed)
          if (!reads.has(listed)) found.push(`${here}: no longer reads ${listed}`);
      }
    }
  }
  const files = new Set(workflows.map((workflow) => workflow.file));
  for (const entry of Object.keys(steps))
    if (files.has(entry.split("/")[0] ?? "") && !readers.has(entry))
      found.push(`${entry}: listed in SECRET_STEPS but no such step reads a secret`);
  return found;
}

/**
 * Scopes a job may hold beyond `contents: read`, keyed `file/job`, with the level (planning#214). Every other scope,
 * read or write, must be absent or `none`.
 */
export const JOB_PERMISSIONS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "codeql.yml/analyze": { "security-events": "write" },
  // planning#299: mints the OIDC token that Workload Identity Federation exchanges for a quota-viewer credential.
  "google-quota-drift.yml/check": { "id-token": "write" },
  // planning#260: reads the last successful push run of this workflow (scripts/ci/changed-files.ts).
  "quality.yml/changes": { actions: "read" },
  "quality.yml/preview": { "pull-requests": "read" },
  "reviewer-record.yml/evaluate": { "pull-requests": "read" },
  "reviewer-record.yml/finish": { statuses: "write" },
  "reviewer-record.yml/start": { statuses: "write" },
};

/**
 * planning#214: the workflow-level `permissions` is exactly `{}`, every job sets its own as a mapping (never
 * `write-all` or `read-all`), and each scope is `none`, `contents: read`, or the level `allowed` lists for that job.
 */
export function permissionViolations(
  workflows: ParsedWorkflow[],
  allowed: Readonly<Record<string, Readonly<Record<string, string>>>> = JOB_PERMISSIONS,
): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    const top = workflow.doc["permissions"];
    if (!isRecord(top) || Object.keys(top).length > 0)
      found.push(`${workflow.file}: workflow permissions must be {}`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const key = `${workflow.file}/${id}`;
      const permissions = job["permissions"];
      if (!isRecord(permissions)) {
        found.push(`${key}: permissions must be a mapping`);
        continue;
      }
      for (const [scope, level] of Object.entries(permissions))
        if (
          level !== "none" &&
          !(scope === "contents" && level === "read") &&
          allowed[key]?.[scope] !== level
        )
          found.push(`${key}: ${scope}: ${String(level)} is not allowed`);
    }
  }
  return found;
}

function isDisabled(condition: unknown): boolean {
  if (condition === false) return true;
  if (typeof condition !== "string") return false;
  return /^(?:\$\{\{\s*)?false(?:\s*\}\})?$/u.test(condition.trim());
}

/** The env value of the step whose `run` contains `needle`, or undefined. */
function stepWith(
  job: Record<string, unknown>,
  needle: string,
): Record<string, unknown> | undefined {
  return stepsOf(job).find(
    (step) => typeof step["run"] === "string" && step["run"].includes(needle),
  );
}

function envOf(step: Record<string, unknown> | undefined, key: string): unknown {
  const env = step?.["env"];
  return isRecord(env) ? env[key] : undefined;
}

/**
 * The parallel smoke (METRO-90) must still run every Playwright project: the `build` job's `--project=` plus
 * the `smoke` matrix cover exactly the projects in the Playwright config, the matrix names no unknown one,
 * every matrix entry installs the browser its project needs, the matrix run step really passes the matrix
 * project and installs the matrix browsers, and no build or smoke job or step is switched off with `if: false`.
 * METRO-168: each project's shards are exactly 1/N to N/N, and both run steps pass the matrix shard and `--shuffle`.
 */
export function smokeProjectViolations(workflow: ParsedWorkflow, configText: string): string[] {
  // The lab project is not a smoke shard: it runs once, in its own step (`vitalsLabViolations`).
  const declared = new Set(
    playwrightProjects(configText).filter((name) => name !== VITALS_LAB_PROJECT),
  );
  const shards = smokeShards(workflow);
  const smoked = new Set(shards.keys());
  const found: string[] = [];
  for (const project of declared)
    if (!smoked.has(project)) found.push(`${workflow.file}: project ${project} is not smoked`);
  for (const project of smoked)
    if (!declared.has(project)) found.push(`${workflow.file}: unknown project ${project}`);
  for (const entry of matrixEntries(workflow))
    if ("browsers" in entry)
      found.push(
        `${workflow.file}: smoke matrix project ${String(entry["project"])} sets browsers; derive it from the project`,
      );
  found.push(
    ...shardSetViolations(
      workflow.file,
      new Map([...shards].filter(([project]) => declared.has(project))),
    ),
  );
  const smoke = workflow.jobs["smoke"] ?? {};
  const run = stepWith(smoke, "bun run smoke");
  if (run === undefined || !/--project="?\$PROJECT"?(?:\s|$)/u.test(String(run["run"])))
    found.push(`${workflow.file}: smoke run step does not pass --project="$PROJECT"`);
  if (envOf(run, "PROJECT") !== "${{ matrix.project }}")
    found.push(`${workflow.file}: smoke run step PROJECT is not the matrix project`);
  const install = stepsOf(smoke).find((step) => runsBrowserInstall(step["run"]));
  if (install === undefined || !String(install["run"]).includes('"$BROWSERS"'))
    found.push(`${workflow.file}: smoke install step does not install "$BROWSERS"`);
  if (envOf(install, "BROWSERS") !== SMOKE_BROWSERS)
    found.push(`${workflow.file}: smoke install step BROWSERS is not the project's browser`);
  for (const id of ["build", "smoke"]) {
    // A failed shard must not cancel its siblings: their results are the rest of the evidence.
    const strategy = workflow.jobs[id]?.["strategy"];
    if (!isRecord(strategy) || strategy["fail-fast"] !== false)
      found.push(`${workflow.file}: job ${id} matrix does not set fail-fast: false`);
    found.push(...shardRunViolations(workflow, id));
  }
  for (const id of ["build", "smoke"]) {
    const job = workflow.jobs[id] ?? {};
    if (isDisabled(job["if"])) found.push(`${workflow.file}: job ${id} is switched off`);
    for (const step of stepsOf(job))
      if (isDisabled(step["if"]))
        found.push(`${workflow.file}: job ${id} step ${String(step["name"])} is switched off`);
  }
  return found;
}

/** Options for setupDriftViolations. */
export interface DriftOptions {
  /** Step names that must be identical in every field (run, env, with, if, timeout) in both jobs. */
  identical?: readonly string[];
  /** Steps allowed in only one of the two jobs, keyed by job id, each with a reason in the call site. */
  onlyIn?: Readonly<Record<string, readonly string[]>>;
}

function stepNames(steps: Record<string, unknown>[]): string[] {
  return steps.map((step) => (typeof step["name"] === "string" ? step["name"] : ""));
}

/**
 * Two jobs that repeat the same setup (METRO-90: `build` and `smoke`) keep the same step names in the same
 * order, the same pinned `uses`, and, for the steps listed in `identical`, the same content. A step present in
 * only one job is a violation unless it is listed in `onlyIn` for that job. Limit: steps that differ on purpose
 * (the browser install, cache keys, the smoke run, the report artifact name) are compared by name and `uses`
 * only, so a change to their content in one job is not caught.
 */
export function setupDriftViolations(
  workflow: ParsedWorkflow,
  first: string,
  second: string,
  options: DriftOptions = {},
): string[] {
  const a = stepsOf(workflow.jobs[first] ?? {});
  const b = stepsOf(workflow.jobs[second] ?? {});
  if (a.length === 0 || b.length === 0)
    return [`${workflow.file}: job ${first} or ${second} has no steps`];
  const found: string[] = [];
  const namesA = stepNames(a);
  const namesB = stepNames(b);
  for (const [job, names, others] of [
    [first, namesA, namesB],
    [second, namesB, namesA],
  ] as const)
    for (const name of names)
      if (!others.includes(name) && !(options.onlyIn?.[job] ?? []).includes(name))
        found.push(`${workflow.file}: step "${name}" is only in ${job}`);
  const commonA = namesA.filter((name) => namesB.includes(name));
  const commonB = namesB.filter((name) => namesA.includes(name));
  if (commonA.join("\n") !== commonB.join("\n"))
    found.push(`${workflow.file}: shared steps of ${first} and ${second} are in a different order`);
  for (const name of commonA) {
    const left = a.find((step) => step["name"] === name) ?? {};
    const right = b.find((step) => step["name"] === name) ?? {};
    if (left["uses"] !== right["uses"])
      found.push(
        `${workflow.file}: step "${name}" uses a different action in ${first} and ${second}`,
      );
    else if (
      (options.identical ?? []).includes(name) &&
      JSON.stringify(left) !== JSON.stringify(right)
    )
      found.push(`${workflow.file}: step "${name}" differs between ${first} and ${second}`);
  }
  return found;
}

// `matrix.key == literal`, `!=` too, either order. A literal is a single-quoted string (`''` escapes a quote), a
// number, true, false or null. GitHub compares names and strings case-insensitively, hence the "i" flag.
const MATRIX_KEY = String.raw`matrix\.([\w-]+)`;
const MATRIX_OP = String.raw`\s*(==|!=)\s*`;
const MATRIX_LITERAL = String.raw`(?:'((?:[^']|'')*)'|(-?\d[\w.]*|true|false|null)\b)`;
const MATRIX_CONDITION = new RegExp(
  String.raw`\b${MATRIX_KEY}${MATRIX_OP}${MATRIX_LITERAL}|${MATRIX_LITERAL}${MATRIX_OP}${MATRIX_KEY}\b`,
  "giu",
);
// Any matrix reference left once those comparisons are removed: bracket access, contains(), a matrix operand.
const MATRIX_REFERENCE = /\bmatrix\s*[.[]/iu;

/** Every value a job's matrix gives each key: its own lists plus its `include` entries. Undefined when dynamic. */
function matrixValues(job: Record<string, unknown>): Map<string, Set<string>> | undefined {
  const strategy = job["strategy"];
  const matrix = isRecord(strategy) ? strategy["matrix"] : {};
  if (!isRecord(matrix)) return undefined;
  const values = new Map<string, Set<string>>();
  const add = (raw: string, value: unknown) => {
    const key = raw.toLowerCase();
    values.set(key, (values.get(key) ?? new Set()).add(String(value).toLowerCase()));
  };
  // shortcut: `exclude` is ignored, so a value every combination excludes still counts; read it if one is used.
  for (const [key, list] of Object.entries(matrix))
    if (key !== "include" && key !== "exclude" && Array.isArray(list))
      for (const value of list as unknown[]) add(key, value);
  const include = matrix["include"];
  if (Array.isArray(include))
    for (const entry of (include as unknown[]).filter(isRecord))
      for (const [key, value] of Object.entries(entry)) add(key, value);
  return values;
}

/**
 * planning#292: a skipped job is never expanded, so GitHub lists an expression in its `name` as raw text
 * (`Smoke ${{ matrix.project }} ...`). A job is skippable by its own `if` or by `needs` (a failed or skipped
 * dependency), so such a job keeps a static name; a matrix job then gets its values appended when it runs.
 */
export function skippableJobNameViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs))
      if (
        (job["if"] !== undefined || job["needs"] !== undefined) &&
        JSON.stringify(job["name"] ?? "").includes("${{")
      )
        found.push(
          `${workflow.file} job ${id}: a job with an if or needs has an expression in its name`,
        );
  return found;
}

/**
 * planning#246: a job or step `if` that compares `matrix.<key>` with a literal must name a value the job's matrix
 * has. A value no matrix entry has makes the step silently never run (route-cost on `1/4` against a 1/3 matrix).
 * A dynamic matrix cannot be read here, so a literal condition on one fails too. Fails closed: any other matrix
 * reference in an `if` (bracket access, a function call, a matrix operand) is an "unparsed matrix condition".
 */
export function matrixConditionViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const values = matrixValues(job);
      const check = (where: string, condition: unknown) => {
        if (typeof condition !== "string") return;
        for (const match of condition.matchAll(MATRIX_CONDITION)) {
          const key = (match[1] ?? match[8] ?? "").toLowerCase();
          const value = (match[3] ?? match[4] ?? match[5] ?? match[6] ?? "")
            .replaceAll("''", "'")
            .toLowerCase();
          if (values?.get(key)?.has(value) !== true)
            found.push(`${where}: ${match[0]} names a value the job's matrix does not have`);
        }
        if (MATRIX_REFERENCE.test(condition.replaceAll(MATRIX_CONDITION, " ")))
          found.push(`${where}: unparsed matrix condition`);
      };
      const where = `${workflow.file} job ${id}`;
      check(where, job["if"]);
      for (const step of stepsOf(job)) check(`${where} step ${String(step["name"])}`, step["if"]);
    }
  return found;
}
