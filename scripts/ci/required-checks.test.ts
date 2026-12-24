import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

/**
 * The checks the `main` ruleset requires that a workflow job produces. A required check whose job is renamed stays
 * Pending on every pull request, so each must be a job name in one of these workflows. The other two required checks
 * are not jobs: `Reviewer record` is a commit status and `CodeQL` is a code scanning result.
 */
const JOB_CONTEXTS = [
  "Quality gates",
  "Dependency review",
  "Analyze (javascript-typescript)",
  "Analyze (actions)",
];

const WORKFLOWS = ["codeql.yml", "quality.yml"];

/**
 * The check names a job produces: its `name` (or key), once per `matrix.include` entry when it uses one. Any other
 * matrix makes GitHub change the names in ways this does not model, so the job produces no name here (fail closed).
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

/** The required job contexts the workflows do not produce; `edit` changes one workflow's text first. */
function missing(edit: (file: string, text: string) => string = (_, text) => text): string[] {
  const names = new Set(
    WORKFLOWS.flatMap((file) =>
      produced(edit(file, readFileSync(`.github/workflows/${file}`, "utf8"))),
    ),
  );
  return JOB_CONTEXTS.filter((context) => !names.has(context));
}

test("every required Actions check is a job name in codeql or quality; renaming one, dropping a CodeQL language or adding a matrix axis fails", () => {
  expect(missing()).toEqual([]);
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
    ["codeql.yml", "    name: Dependency review\n", "    name: Review\n", ["Dependency review"]],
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
