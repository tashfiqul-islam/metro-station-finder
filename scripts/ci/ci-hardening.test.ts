import { readdirSync, readFileSync } from "node:fs";

import {
  BOT_TERMS,
  botExclusionViolations,
  cancelViolations,
  credentialedCacheViolations,
  isCredentialed,
  PULL_REQUEST_EVENT_TERM,
  permissionViolations,
  SAME_REPOSITORY_TERM,
  secretViolations,
  statusWriteViolations,
  toParsedWorkflow,
} from "./workflow-policy";

const real = readdirSync(".github/workflows")
  .filter((name) => /\.ya?ml$/u.test(name))
  .map((name) =>
    toParsedWorkflow(name, Bun.YAML.parse(readFileSync(`.github/workflows/${name}`, "utf8"))),
  );

/** A one-job workflow from YAML text: `on` is the trigger block, `job` the job body. */
function fixture(job: string, on = "  pull_request:\n") {
  return toParsedWorkflow(
    "fixture.yml",
    Bun.YAML.parse(`on:\n${on}permissions: {}\njobs:\n  one:\n    runs-on: ubuntu-24.04\n${job}`),
  );
}

const deploy = (extra = "") => `    steps:
${extra}      - name: Deploy
        run: wrangler deploy
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
`;
const terms = [PULL_REQUEST_EVENT_TERM, SAME_REPOSITORY_TERM, ...BOT_TERMS];
const guarded = (list: readonly string[]) => `    if: \${{ ${list.join(" && ")} }}\n`;

/** A job whose one step, Read, runs `run` with `V` set to `env`. */
const step = (env: string, run = "echo") =>
  `    steps:\n      - name: Read\n        run: ${run}\n        env:\n          V: ${env}\n`;
const check = (job: string, allowed: readonly string[] = []) =>
  secretViolations([fixture(job)], { "fixture.yml/one/Read": allowed }, {});
const withPermissions = (permissions: string) =>
  fixture(`    permissions: ${permissions}\n    steps: []\n`);

test("every real workflow passes every policy rule", () => {
  expect(real.length).toBeGreaterThan(5);
  expect([
    ...credentialedCacheViolations(real),
    ...botExclusionViolations(real),
    ...secretViolations(real),
    ...permissionViolations(real),
    ...cancelViolations(real),
    ...statusWriteViolations(real),
  ]).toEqual([]);
});

test("METRO-47 a credentialed job may not restore a cache, an artifact or mise's cache", () => {
  const cache = "      - name: Cache\n        uses: actions/cache@x\n";
  const mise = "      - name: Mise\n        uses: jdx/mise-action@x\n";
  expect(credentialedCacheViolations([fixture(deploy(cache + mise), "  push:\n")])).toEqual([
    "fixture.yml job one step Cache: restores a cache or artifact",
    "fixture.yml job one step Mise: mise-action without cache: false",
  ]);
  // The same steps in a job without a credential are fine.
  expect(credentialedCacheViolations([fixture(`    steps:\n${cache}${mise}`)])).toEqual([]);
});

test("METRO-47 a credentialed pull request job ANDs every bot, fork and event term", () => {
  const on = "  pull_request:\n  push:\n";
  expect(botExclusionViolations([fixture(guarded(terms) + deploy(), on)])).toEqual([]);
  for (const missing of terms)
    expect(
      botExclusionViolations([
        fixture(guarded(terms.filter((term) => term !== missing)) + deploy(), on),
      ]),
    ).toEqual([`fixture.yml job one: if lacks ${missing}`]);
  for (const job of [deploy(), `    if: \${{ true || (${terms.join(" && ")}) }}\n${deploy()}`])
    expect(botExclusionViolations([fixture(job, on)])).toEqual([
      "fixture.yml job one: if is missing or contains ||",
    ]);
});

test("planning#214 a secret is read only by a listed step, by listed names, in env or with", () => {
  expect(check(step("${{ secrets.A }}"), ["A"])).toEqual([]);
  expect(check(step("${{ github.sha }}"))).toEqual([
    "fixture.yml/one/Read: listed in SECRET_STEPS but no such step reads a secret",
  ]);
  for (const [value, read] of [
    ["${{ secrets.B }}", "B"],
    ["${{ SECRETS.B }}", "B"],
    ["${{ secrets['B'] }}", "B"],
    ["${{ format('{0}', secrets.B) }}", "B"],
    ["${{ format('}}', secrets.B) }}", "B"],
    ["${{ toJSON(secrets) }}", "secrets"],
    ["${{ github.token }}", "github.token"],
    ["${{ github['token'] }}", "github.token"],
    ["${{ toJSON(github) }}", "github.token"],
  ] as const)
    expect(check(step(value), ["A"]), value).toEqual([
      `fixture.yml/one/Read: may not read ${read}`,
      "fixture.yml/one/Read: no longer reads A",
    ]);
  expect(check(step("${{ secrets.A }}", "echo ${{ secrets.A }}"), ["A"])).toEqual([
    "fixture.yml/one/Read: reads a secret outside env or with",
  ]);
});

test("planning#214 no secret at workflow or job level, no local action, only the listed environment", () => {
  const plain = "    steps:\n      - name: Say\n        run: echo\n";
  const run = (workflow: ReturnType<typeof fixture>) => secretViolations([workflow], {}, {});
  const atTop = fixture(plain);
  atTop.doc["env"] = { T: "${{ secrets.T }}" };
  expect(run(atTop)).toEqual(["fixture.yml: reads a secret at workflow level"]);
  expect(run(fixture(`    secrets: inherit\n${plain}`))).toEqual([
    "fixture.yml/one: reads a secret at job level",
  ]);
  expect(run(fixture("    steps:\n      - name: Setup\n        uses: ./setup\n"))).toEqual([
    "fixture.yml/one/Setup: local actions are not scanned for secret reads",
  ]);
  expect(run(fixture(`    environment: production\n${plain}`))).toEqual([
    "fixture.yml/one: environment production is not undefined",
  ]);
});

test("planning#214 workflow permissions are {} and each job holds only its listed scopes", () => {
  expect(permissionViolations([withPermissions("{ contents: read }")])).toEqual([]);
  expect(permissionViolations([withPermissions("{ contents: write, id-token: write }")])).toEqual([
    "fixture.yml/one: contents: write is not allowed",
    "fixture.yml/one: id-token: write is not allowed",
  ]);
  expect(permissionViolations([withPermissions("write-all")])).toEqual([
    "fixture.yml/one: permissions must be a mapping",
  ]);
  const top = withPermissions("{}");
  top.doc["permissions"] = { contents: "read" };
  expect(permissionViolations([top])).toEqual(["fixture.yml: workflow permissions must be {}"]);
});

const cancel = (value: string) =>
  `    concurrency:\n      group: g\n      cancel-in-progress: ${value}\n`;
const statusJob = (steps: string) =>
  fixture(`    permissions:\n      statuses: write\n    steps:\n${steps}`);

test("METRO-47 every way a job can see a credential makes it credentialed", () => {
  const plain = "    steps:\n      - name: Say\n        run: echo\n";
  for (const [job, on, expected] of [
    [plain, undefined, false],
    [`    environment: production\n${plain}`, undefined, true],
    ["    uses: ./.github/workflows/deploy.yml\n    secrets: inherit\n", undefined, true],
    ["    uses: ./.github/workflows/deploy.yml\n", undefined, true],
    [plain, "  workflow_call:\n", true],
    [`    permissions:\n      id-token: write\n${plain}`, undefined, true],
    [`    permissions:\n      id-token: none\n${plain}`, undefined, false],
    [`${plain}        env:\n          ALL: \${{ toJSON(secrets) }}\n`, undefined, true],
    [`    env:\n      T: \${{ secrets.ANY }}\n${plain}`, undefined, true],
    [`    env:\n      T: \${{ github.token }}\n${plain}`, undefined, false],
  ] as const) {
    const parsed = fixture(job, on);
    expect(isCredentialed(parsed, parsed.jobs["one"] ?? {}), job).toBe(expected);
  }
});

test("METRO-59 credentialed work never cancels in progress", () => {
  expect(cancelViolations([fixture(cancel("false") + deploy(), "  push:\n")])).toEqual([]);
  expect(cancelViolations([fixture(cancel("true") + deploy(), "  push:\n")])).toEqual([
    "fixture.yml job one: credentialed work must never cancel in progress",
  ]);
  const workflowLevel = fixture(deploy(), "  workflow_dispatch:\n");
  workflowLevel.doc["concurrency"] = { group: "g", "cancel-in-progress": true };
  expect(cancelViolations([workflowLevel])).toEqual([
    "fixture.yml: credentialed work must never cancel in progress",
  ]);
  // A job without a credential may cancel.
  expect(cancelViolations([fixture(`${cancel("true")}    steps: []\n`, "  push:\n")])).toEqual([]);
});

test("planning#211 a job that can write statuses or checks runs only run steps", () => {
  expect(statusWriteViolations([statusJob("      - name: Post\n        run: gh api x\n")])).toEqual(
    [],
  );
  expect(
    statusWriteViolations([
      statusJob("      - name: Check out\n        uses: actions/checkout@x\n"),
    ]),
  ).toEqual(["fixture.yml/one/Check out: must be a run step with no uses"]);
  expect(
    statusWriteViolations([
      fixture("    permissions: write-all\n    uses: ./.github/workflows/x.yml\n"),
    ]),
  ).toEqual(["fixture.yml/one: must not call a reusable workflow"]);
});
