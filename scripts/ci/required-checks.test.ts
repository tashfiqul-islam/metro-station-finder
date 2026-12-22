import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

// planning#273: a required check whose job is renamed, or whose CodeQL language is dropped, stays Pending on every
// pull request. Each GitHub Actions context the rulesets require must be a job name one of these workflows produces.

/** The contexts the `main` ruleset requires; GitHub Actions is app 15368, Advanced Security app 57789. */
const REQUIRED_CHECKS: readonly { context: string; integrationId: number }[] = [
  { context: "Quality gates", integrationId: 15368 },
  { context: "Reviewer record", integrationId: 15368 },
  { context: "Dependency review", integrationId: 15368 },
  { context: "Analyze (javascript-typescript)", integrationId: 15368 },
  { context: "Analyze (actions)", integrationId: 15368 },
  { context: "CodeQL", integrationId: 57789 },
];

const WORKFLOWS = ["codeql.yml", "dependency-review.yml", "quality.yml"];

/** Required contexts no workflow job produces, and what reports them instead. */
const NOT_JOBS: Record<string, string> = {
  "Reviewer record":
    "a commit status set by reviewer-record.yml (reviewer-record-workflow.test.ts)",
  CodeQL: "the code scanning result of GitHub Advanced Security",
};

/**
 * The check names a job produces: its `name` (or key), once per `matrix.include` entry when it uses one. A matrix
 * with any other axis, one built by an expression, or include entries under a name with no `${{ matrix.* }}` (GitHub
 * appends the values, as in `Quality gates (ubuntu-24.04)`) changes the names in ways this does not model, so the
 * job produces no name here and a required job that gains one fails (fail closed).
 */
function jobNames(key: string, job: Record<string, unknown>): string[] {
  const name = typeof job["name"] === "string" ? job["name"] : key;
  const strategy = isRecord(job["strategy"]) ? job["strategy"] : {};
  const matrix = strategy["matrix"] ?? {};
  if (!isRecord(matrix)) return [];
  if (Object.keys(matrix).some((axis) => axis !== "include")) return [];
  const include = Array.isArray(matrix["include"]) ? matrix["include"].filter(isRecord) : [];
  if (!name.includes("${{")) return include.length === 0 ? [name] : [];
  return include.map((entry) =>
    name.replaceAll(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/gu, (_, field: string) => {
      const value = entry[field];
      if (typeof value !== "string") throw new Error(`${key}: matrix entry has no ${field}`);
      return value;
    }),
  );
}

function produced(text: string): string[] {
  const doc: unknown = Bun.YAML.parse(text);
  const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? doc["jobs"] : {};
  return Object.entries(jobs).flatMap(([key, job]) => (isRecord(job) ? jobNames(key, job) : []));
}

const JOB_CONTEXTS = REQUIRED_CHECKS.filter((check) => !(check.context in NOT_JOBS));

/** The required job contexts the workflows do not produce; `edit` changes one workflow's text first. */
function missing(edit: (file: string, text: string) => string = (_, text) => text): string[] {
  const names = new Set(
    WORKFLOWS.flatMap((file) =>
      produced(edit(file, readFileSync(`.github/workflows/${file}`, "utf8"))),
    ),
  );
  return JOB_CONTEXTS.map((check) => check.context).filter((context) => !names.has(context));
}

test("planning#273 every required Actions check is a job name in codeql, dependency-review or quality", () => {
  expect(JOB_CONTEXTS.map((check) => check.context)).toEqual([
    "Quality gates",
    "Dependency review",
    "Analyze (javascript-typescript)",
    "Analyze (actions)",
  ]);
  for (const check of JOB_CONTEXTS) expect(check.integrationId, check.context).toBe(15368);
  expect(missing()).toEqual([]);
});

test("planning#273 renaming a required job, dropping a CodeQL language or adding a matrix axis fails", () => {
  const cases: [string, string, string, string[]][] = [
    ["quality.yml", "    name: Quality gates\n", "    name: Quality gate\n", ["Quality gates"]],
    [
      "quality.yml",
      "    name: Quality gates\n",
      "    name: Quality gates\n    strategy:\n      matrix:\n        os: [ubuntu-24.04]\n",
      ["Quality gates"],
    ],
    [
      "quality.yml",
      "    name: Quality gates\n",
      "    name: Quality gates\n    strategy:\n      matrix:\n        include:\n          - os: ubuntu-24.04\n",
      ["Quality gates"],
    ],
    [
      "dependency-review.yml",
      "    name: Dependency review\n",
      "    name: Review\n",
      ["Dependency review"],
    ],
    [
      "codeql.yml",
      "name: Analyze (",
      "name: CodeQL (",
      ["Analyze (javascript-typescript)", "Analyze (actions)"],
    ],
    ["codeql.yml", "- language: actions\n", "- language: python\n", ["Analyze (actions)"]],
    [
      "codeql.yml",
      "          - language: javascript-typescript\n            build-mode: none\n",
      "",
      ["Analyze (javascript-typescript)"],
    ],
  ];
  for (const [workflow, from, to, contexts] of cases) {
    const result = missing((file, text) => {
      if (file !== workflow) return text;
      if (!text.includes(from)) throw new Error(`${file} has no ${JSON.stringify(from)}`);
      return text.replace(from, to);
    });
    for (const context of contexts) expect(result, `${workflow}: ${to}`).toContain(context);
  }
});
