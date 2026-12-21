import { isRecord } from "../lib/guards.ts";

/**
 * Workflow rules that actionlint and zizmor (`lint:workflows`) do not cover and that stop real harm: which steps may
 * read which secret, which jobs may hold which scope or environment, no restored cache where a credential lives, and
 * no bot or fork pull request reaching a credential. zizmor already enforces SHA pins, `persist-credentials: false`,
 * template injection and dangerous triggers. Run over every workflow by `ci-hardening.test.ts`.
 */

/** One parsed workflow file: its name, the whole document and its jobs. */
export interface ParsedWorkflow {
  file: string;
  doc: Record<string, unknown>;
  jobs: Record<string, Record<string, unknown>>;
}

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
};

/** The GitHub environment each job may use, keyed `file/job`; every other job uses none (planning#214). */
export const JOB_ENVIRONMENTS: Readonly<Record<string, string>> = {
  "cloudflare-token-check.yml/check": "preview",
  "preview-cleanup.yml/cleanup": "preview",
  "production-deploy.yml/deploy": "production",
  "quality.yml/preview": "preview",
};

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

/** Shapes one parsed YAML document (the caller parses; Bun's parser is only typed in tests). */
export function toParsedWorkflow(file: string, doc: unknown): ParsedWorkflow {
  if (!isRecord(doc)) throw new Error(`${file} is not a mapping`);
  const jobs: Record<string, Record<string, unknown>> = {};
  const raw = doc["jobs"];
  if (isRecord(raw)) for (const [id, job] of Object.entries(raw)) if (isRecord(job)) jobs[id] = job;
  return { file, doc, jobs };
}

const NAMED_SECRET = /\bsecrets\s*(?:\.\s*(\w+)|\[\s*['"](\w+)['"]\s*\])/giu;
// `github` not followed by `.` and a property other than `token` (`github.sha` reads nothing secret).
const GITHUB_READ = /\bgithub\b(?!\s*\.\s*(?!token\b)[a-z_])/iu;

/** Every string inside a value, keys excluded. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return (value as unknown[]).flatMap(strings);
  return isRecord(value) ? Object.values(value).flatMap(strings) : [];
}

/**
 * What the expressions in a value read, failing closed: each named secret (upper case), "secrets" for any other use
 * of the context (`toJSON(secrets)`), and "github.token" for any `github` that is not a plain property. Each
 * expression is scanned from its `${{` to the next one or the end of its string, so a `}}` inside a string literal
 * cannot end it early; plain text without `${{` (a step name) is never scanned.
 */
function reads(value: unknown): Set<string> {
  const found = new Set<string>();
  for (const inner of strings(value).flatMap((text) => text.split("${{").slice(1))) {
    for (const named of inner.matchAll(NAMED_SECRET))
      found.add((named[1] ?? named[2] ?? "").toUpperCase());
    if (/\bsecrets\b/iu.test(inner.replaceAll(NAMED_SECRET, ""))) found.add("secrets");
    if (GITHUB_READ.test(inner)) found.add("github.token");
  }
  return found;
}

function stepsOf(job: Record<string, unknown>): Record<string, unknown>[] {
  const steps = job["steps"];
  return Array.isArray(steps) ? (steps as unknown[]).filter(isRecord) : [];
}

function triggersOf(doc: Record<string, unknown>): string[] {
  const triggers = doc["on"];
  if (typeof triggers === "string") return [triggers];
  if (Array.isArray(triggers)) return (triggers as unknown[]).map(String);
  return isRecord(triggers) ? Object.keys(triggers) : [];
}

/** Whether a value reads the secrets context (`github.token` alone does not make a job credentialed). */
function readsSecret(value: unknown): boolean {
  return [...reads(value)].some((read) => read !== "github.token");
}

/**
 * A job that can see a credential: a Cloudflare name, any secret read, a GitHub `environment:`, `secrets:`, a
 * reusable workflow (`uses:`), a `workflow_call` trigger, or `id-token: write` (planning#299).
 */
export function isCredentialed(workflow: ParsedWorkflow, job: Record<string, unknown>): boolean {
  if (/CLOUDFLARE_/u.test(JSON.stringify(job)) || readsSecret(job)) return true;
  if (readsSecret(workflow.doc["env"])) return true;
  if (isRecord(job["permissions"]) && job["permissions"]["id-token"] === "write") return true;
  if (job["environment"] !== undefined || job["secrets"] !== undefined) return true;
  return job["uses"] !== undefined || triggersOf(workflow.doc).includes("workflow_call");
}

/**
 * A credentialed job restores no cache or shared artifact, and every `jdx/mise-action` step sets `cache: false`:
 * `bunx wrangler` runs node_modules code with the token in its environment (METRO-47).
 */
export function credentialedCacheViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!isCredentialed(workflow, job)) continue;
      for (const step of stepsOf(job)) {
        const uses = typeof step["uses"] === "string" ? step["uses"] : "";
        const here = `${workflow.file} job ${id} step ${typeof step["name"] === "string" ? step["name"] : uses}`;
        if (/^actions\/(cache|download-artifact)\b/u.test(uses))
          found.push(`${here}: restores a cache or artifact`);
        const inputs = isRecord(step["with"]) ? step["with"] : {};
        if (uses.startsWith("jdx/mise-action") && inputs["cache"] !== false)
          found.push(`${here}: mise-action without cache: false`);
      }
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
 * A credentialed job in a pull request workflow ANDs the same-repository check, every bot exclusion and, when the
 * workflow has other triggers, the pull request event check, with no `||` (METRO-47): no fork or bot gets a token.
 */
export function botExclusionViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    const triggers = triggersOf(workflow.doc);
    if (!triggers.includes("pull_request")) continue;
    const required: string[] = [...BOT_TERMS, SAME_REPOSITORY_TERM];
    if (triggers.length > 1) required.push(PULL_REQUEST_EVENT_TERM);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (!isCredentialed(workflow, job)) continue;
      const terms = conjunction(job["if"]);
      if (terms === undefined)
        found.push(`${workflow.file} job ${id}: if is missing or contains ||`);
      else
        for (const term of required)
          if (!terms.includes(term)) found.push(`${workflow.file} job ${id}: if lacks ${term}`);
    }
  }
  return found;
}

/**
 * planning#214: secrets and `github.token` are read only by a step listed in `steps`, only the names listed for it,
 * and only in its `env` or `with`; never at workflow or job level, never by `secrets:` on a job, never through a
 * local action (not scanned). Each job's environment is exactly the one in `environments`, or none. A listed name
 * the step no longer reads, or an entry no step matches, is stale.
 */
export function secretViolations(
  workflows: ParsedWorkflow[],
  steps: Readonly<Record<string, readonly string[]>> = SECRET_STEPS,
  environments: Readonly<Record<string, string>> = JOB_ENVIRONMENTS,
): string[] {
  const found: string[] = [];
  const readers = new Set<string>();
  for (const workflow of workflows) {
    const { jobs: _jobs, ...top } = workflow.doc;
    if (reads(top).size > 0) found.push(`${workflow.file}: reads a secret at workflow level`);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const key = `${workflow.file}/${id}`;
      const { steps: _steps, ...rest } = job;
      if (job["secrets"] !== undefined || reads(rest).size > 0)
        found.push(`${key}: reads a secret at job level`);
      const raw = job["environment"];
      const environment = isRecord(raw) ? raw["name"] : raw;
      if (environment !== environments[key])
        found.push(
          `${key}: environment ${String(environment)} is not ${String(environments[key])}`,
        );
      for (const step of stepsOf(job)) {
        const here = `${key}/${String(step["name"])}`;
        if (typeof step["uses"] === "string" && step["uses"].startsWith("./"))
          found.push(`${here}: local actions are not scanned for secret reads`);
        const { env: _env, with: _with, ...other } = step;
        if (reads(other).size > 0) found.push(`${here}: reads a secret outside env or with`);
        const stepReads = reads(step);
        if (stepReads.size === 0) continue;
        if (readers.has(here)) found.push(`${here}: two steps that read a secret share this name`);
        readers.add(here);
        const allowed = steps[here] ?? [];
        for (const read of stepReads)
          if (!allowed.includes(read)) found.push(`${here}: may not read ${read}`);
        for (const listed of allowed)
          if (!stepReads.has(listed)) found.push(`${here}: no longer reads ${listed}`);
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
 * planning#214: the workflow-level `permissions` is exactly `{}`, every job sets its own as a mapping, and each scope
 * is `none`, `contents: read`, or the level `allowed` lists for that job.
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

/** Whether a `concurrency` block may cancel a run in progress (anything but absent or `false`). */
function cancels(concurrency: unknown): boolean {
  return (
    isRecord(concurrency) &&
    concurrency["cancel-in-progress"] !== undefined &&
    concurrency["cancel-in-progress"] !== false
  );
}

/**
 * METRO-59: credentialed work never cancels in progress, since a cancelled deploy or cleanup can leave a half-done
 * state. A credentialed job's own `concurrency`, and the workflow's when the workflow is not triggered by pull
 * requests, sets `cancel-in-progress` absent or `false`.
 */
export function cancelViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows) {
    const credentialed = Object.entries(workflow.jobs).filter(([, job]) =>
      isCredentialed(workflow, job),
    );
    if (
      credentialed.length > 0 &&
      !triggersOf(workflow.doc).includes("pull_request") &&
      cancels(workflow.doc["concurrency"])
    )
      found.push(`${workflow.file}: credentialed work must never cancel in progress`);
    for (const [id, job] of credentialed)
      if (cancels(job["concurrency"]))
        found.push(`${workflow.file} job ${id}: credentialed work must never cancel in progress`);
  }
  return found;
}

/**
 * planning#211: a job granted `statuses: write` or `checks: write` (or `write-all`) can make a required check pass,
 * so it runs no checkout, no action and no reusable workflow: only `run` steps.
 */
export function statusWriteViolations(workflows: ParsedWorkflow[]): string[] {
  const found: string[] = [];
  for (const workflow of workflows)
    for (const [id, job] of Object.entries(workflow.jobs)) {
      const permissions = job["permissions"];
      const grants =
        permissions === "write-all" ||
        (isRecord(permissions) &&
          (permissions["statuses"] === "write" || permissions["checks"] === "write"));
      if (!grants) continue;
      const key = `${workflow.file}/${id}`;
      if (job["uses"] !== undefined) found.push(`${key}: must not call a reusable workflow`);
      for (const step of stepsOf(job))
        if (step["uses"] !== undefined || typeof step["run"] !== "string")
          found.push(`${key}/${String(step["name"])}: must be a run step with no uses`);
    }
  return found;
}
