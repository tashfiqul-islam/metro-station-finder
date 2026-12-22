import { readdirSync, readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

/**
 * METRO-47, planning#330: the one workflow rule zizmor and actionlint do not cover. On `pull_request`, GitHub hands
 * secrets to any branch in this repository, including Renovate's, whose dependency code (`bun install`, `wrangler`)
 * then runs beside the token. zizmor's bot-conditions audit only flags a spoofable bot check; it does not require one.
 * So a credentialed job in a pull request workflow ANDs the same-repository check and every bot exclusion, never `||`.
 */
const REQUIRED = [
  "github.event.pull_request.head.repo.full_name == github.repository",
  "!endsWith(github.actor, '[bot]')",
  "!endsWith(github.event.pull_request.user.login, '[bot]')",
  "github.event.pull_request.user.type != 'Bot'",
  "github.event.sender.type != 'Bot'",
];

/** Violations in one workflow's text: each credentialed job (an environment or a `secrets` expression) without every term. */
function violations(file: string, text: string): string[] {
  const doc: unknown = Bun.YAML.parse(text);
  if (!isRecord(doc) || !isRecord(doc["on"]) || !("pull_request" in doc["on"])) return [];
  const jobs = isRecord(doc["jobs"]) ? doc["jobs"] : {};
  return Object.entries(jobs).flatMap(([id, job]) => {
    if (!isRecord(job)) return [];
    if (job["environment"] === undefined && !/\$\{\{[^}]*\bsecrets\b/u.test(JSON.stringify(job)))
      return [];
    const condition = typeof job["if"] === "string" ? job["if"] : "";
    if (condition === "" || condition.includes("||"))
      return [`${file} job ${id}: if is missing or contains ||`];
    const terms = new Set(
      condition
        .replaceAll(/^\$\{\{|\}\}$/gu, "")
        .split("&&")
        .map((term) => term.trim()),
    );
    return REQUIRED.filter((term) => !terms.has(term)).map(
      (term) => `${file} job ${id}: if lacks ${term}`,
    );
  });
}

test("METRO-47 every credentialed pull request job excludes forks and bots", () => {
  const files = readdirSync(".github/workflows").filter((name) => /\.ya?ml$/u.test(name));
  expect(files.length).toBeGreaterThan(3);
  expect(
    files.flatMap((name) => violations(name, readFileSync(`.github/workflows/${name}`, "utf8"))),
  ).toEqual([]);
});

/** A pull request workflow with one credentialed job guarded by `condition`. */
const workflow = (condition: string) =>
  `on:\n  pull_request:\njobs:\n  one:\n    if: \${{ ${condition} }}\n    environment: preview\n    steps: []\n`;

test("METRO-47 the rule catches a missing term and an OR", () => {
  expect(violations("x.yml", workflow(REQUIRED.join(" && ")))).toEqual([]);
  expect(violations("x.yml", workflow(REQUIRED.slice(1).join(" && ")))).toEqual([
    `x.yml job one: if lacks ${REQUIRED[0]}`,
  ]);
  expect(violations("x.yml", workflow(`true || (${REQUIRED.join(" && ")})`))).toEqual([
    "x.yml job one: if is missing or contains ||",
  ]);
});
