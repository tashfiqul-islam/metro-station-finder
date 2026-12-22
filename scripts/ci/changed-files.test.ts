import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withFakeGh } from "../lib/fake-gh";
import { cleanGitEnv } from "../lib/git-env";
import {
  changedFilesMain,
  FALLBACK,
  ghGreenPushRuns,
  ghLastGreenPush,
  gitChangedPaths,
  gitIsAncestor,
  gitProcessEnv,
  isProductChange,
  productFor,
  type RangeDeps,
  touchesProductCode,
} from "./changed-files";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
/** planning#260: head of the last successful Quality push run, the start of a push's range. */
const GREEN = "c".repeat(40);
const ZERO = "0".repeat(40);
const pr = { EVENT_NAME: "pull_request", BASE_SHA: BASE, HEAD_SHA: HEAD };
/** planning#260, planning#282: a push to the integration branch `main`; `after` is HEAD_SHA, BASE_SHA is not used. */
const push = { EVENT_NAME: "push", REF: "refs/heads/main", HEAD_SHA: HEAD };
/** The environments that are not a readable filtered range: other events or refs, no event, bad or missing ids. */
const unsafe: Record<string, string | undefined>[] = [
  { ...pr, EVENT_NAME: "push" },
  { ...push, REF: "refs/heads/feature/metro-rebuild" },
  { ...push, REF: "refs/heads/main-2" },
  { ...push, REF: "refs/tags/main" },
  { ...push, REF: "main" },
  { ...push, REF: "" },
  { ...push, HEAD_SHA: ZERO },
  { ...push, HEAD_SHA: "" },
  { ...pr, BASE_SHA: ZERO },
  { ...pr, HEAD_SHA: ZERO },
  { ...pr, EVENT_NAME: "workflow_dispatch", REF: "refs/heads/main" },
  { ...pr, EVENT_NAME: "workflow_dispatch" },
  { ...pr, EVENT_NAME: "merge_group" },
  { ...pr, EVENT_NAME: "" },
  { BASE_SHA: BASE, HEAD_SHA: HEAD },
  { ...pr, BASE_SHA: "main" },
  { EVENT_NAME: "pull_request" },
];
const fails = (what: string) => (): never => {
  throw new Error(`${what} failed`);
};

/** Range dependencies over a fixed change list; the push lookup finds GREEN, an ancestor of every head. */
function deps(paths: readonly string[], extra: Partial<RangeDeps> = {}): RangeDeps {
  return {
    changedPaths: () => [...paths],
    lastGreenPush: () => GREEN,
    isAncestor: () => true,
    log: () => {},
    ...extra,
  };
}

function product(paths: readonly string[], env: Record<string, string | undefined> = pr) {
  return productFor(env, deps(paths));
}

test("planning#328 docs, scripts, GitHub and agent settings, root markdown and tool config are not product", () => {
  for (const path of [
    "README.md",
    "AGENTS.md",
    "docs/agents/testing.md",
    "docs/diagram.png",
    "docs/agents/skills.lock.json",
    "scripts/ci/ci-results.ts",
    "scripts/ci/install-playwright.test.ts",
    "scripts/gates/links.ts",
    "scripts/release/preview.ts",
    ".github/workflows/codeql.yml",
    ".github/workflows/reviewer-record.yml",
    ".github/renovate.json5",
    ".github/CODEOWNERS",
    ".claude/agents/independent-reviewer.md",
    ".vscode/settings.json",
    ".vscode/extensions.json",
    ".editorconfig",
    ".gitignore",
    ".oxlintrc.json",
    ".oxfmtrc.json",
    ".dependency-cruiser.mts",
    "knip.json",
    "hk.pkl",
    ".mise/locks/x",
    "LICENSE",
    "vitest.config.ts",
    "vitest.shared.ts",
  ])
    expect(product(["README.md", path]), path).toBe(false);
  expect(isProductChange(["docs/a.md", "scripts/x.ts", ".github/workflows/x.yml"])).toBe(false);
});

test("planning#328 anything that can change what ships or what the browser jobs run is product", () => {
  for (const path of [
    "apps/web/src/main.tsx",
    "apps/web/docs/x.md",
    "apps/api/src/app.ts",
    "packages/core/README.md",
    "e2e/fare.e2e.ts",
    "scripts/build/prerender.ts",
    "scripts/smoke/smoke-port.ts",
    "scripts/lib/guards.ts",
    "scripts/ci/install-playwright.ts",
    "scripts/gates/bundle.ts",
    "scripts/gates/bundle-budget.ts",
    ".github/workflows/quality.yml",
    "playwright.config.ts",
    "package.json",
    "bun.lock",
    "bunfig.toml",
    "mise.toml",
    "mise.lock",
    ".mise/config.toml",
    "tsconfig.json",
    "tsconfig.base.json",
    "tsconfig.e2e.json",
    "vite.config.ts",
    "wrangler.jsonc",
    // Not on the allow-list: unknown paths run everything.
    ".vscode/tasks.json",
    ".vscode/launch.json",
    ".gitattributes",
    "new-root-file.ts",
    "e2e",
    "docs/../apps/web/x.ts",
    "../README.md",
  ])
    expect(product(["README.md", path]), path).toBe(true);
  expect(product([])).toBe(true);
});

test("planning#328 anything but a readable filtered range runs everything", () => {
  for (const env of unsafe) expect(product(["README.md"], env), JSON.stringify(env)).toBe(true);
  const logs: string[] = [];
  const failing = deps([], { changedPaths: fails("git diff"), log: (m) => logs.push(m) });
  expect(productFor(pr, failing)).toBe(true);
  expect(logs).toEqual([FALLBACK.diffFailed]);
});

test("planning#328 the Reviewer record classifier is apps, packages and e2e; an empty change counts", () => {
  for (const path of ["apps/web/x.ts", "packages/core/README.md", "e2e/a.e2e.ts", "docs/../apps/x"])
    expect(touchesProductCode(["docs/a.md", path]), path).toBe(true);
  expect(touchesProductCode([])).toBe(true);
  for (const path of ["scripts/build/x.ts", "bun.lock", "package.json", "apps", "xapps/a.ts"])
    expect(touchesProductCode([path]), path).toBe(false);
});

test("planning#260 a push is classified from the last green push run's head to after, never from before", () => {
  const seen: string[][] = [];
  const ancestry: string[][] = [];
  const tracked = (paths: string[]) =>
    deps(paths, {
      changedPaths: (base, head) => {
        seen.push([base, head]);
        return paths;
      },
      isAncestor: (ancestor, head) => {
        ancestry.push([ancestor, head]);
        return true;
      },
    });
  // A BASE_SHA (the push's `before`) is ignored: the range starts at the green head.
  const env = { ...push, BASE_SHA: BASE };
  expect(productFor(env, tracked(["README.md", "scripts/ci/ci-results.ts"]))).toBe(false);
  for (const path of ["apps/web/src/main.tsx", "e2e/smoke.spec.ts", "playwright.config.ts"])
    expect(productFor(env, tracked(["README.md", path])), path).toBe(true);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every(([base, head]) => base === GREEN && head === HEAD)).toBe(true);
  expect(ancestry.every(([ancestor, head]) => ancestor === GREEN && head === HEAD)).toBe(true);
  // An empty diff (the green head is `after` itself) or a git failure runs everything.
  expect(product([], push)).toBe(true);
  expect(productFor(push, deps([], { changedPaths: fails("git diff") }))).toBe(true);
});

test("planning#260 a failed, empty or malformed green-run lookup runs the full matrix on a push", () => {
  for (const lastGreenPush of [
    fails("gh api"),
    () => "",
    () => ZERO,
    () => "listing api",
    () => GREEN.toUpperCase(),
    () => `${GREEN}\n${GREEN}`,
  ])
    expect(productFor(push, deps(["README.md"], { lastGreenPush })), String(lastGreenPush)).toBe(
      true,
    );
});

test("planning#260 a green head that is not an ancestor of after, or an ancestry check that fails, runs everything", () => {
  for (const isAncestor of [() => false, fails("git merge-base")])
    expect(productFor(push, deps(["README.md"], { isAncestor }))).toBe(true);
});

test("planning#260 a pull request never looks up push runs", () => {
  const docs = deps(["README.md"], {
    lastGreenPush: fails("lookup"),
    isAncestor: fails("ancestry"),
  });
  expect(productFor(pr, docs)).toBe(false);
});

const rev = (name: string) => execFileSync("git", ["rev-parse", name], { encoding: "utf8" }).trim();

test("planning#260 gitIsAncestor answers from git merge-base and throws when git cannot tell", () => {
  const head = rev("HEAD");
  const parent = rev("HEAD~1");
  expect(gitIsAncestor(parent, head)).toBe(true);
  expect(gitIsAncestor(head, head)).toBe(true);
  expect(gitIsAncestor(head, parent)).toBe(false);
  expect(() => gitIsAncestor("f".repeat(40), head)).toThrow("git merge-base failed");
});

test("planning#260 ghGreenPushRuns asks for recent successful push runs of quality.yml on the branch", async () => {
  expect(() => ghGreenPushRuns({})).toThrow("REPOSITORY is not owner/name");
  expect(() => ghGreenPushRuns({ REPOSITORY: "o/r; rm" })).toThrow("REPOSITORY is not owner/name");
  expect(() => ghLastGreenPush({})).toThrow("REPOSITORY is not owner/name");
  await withFakeGh(() => {
    // The stand-in gh prints its arguments (the first resolved as a path, so only the rest is compared).
    expect(ghGreenPushRuns({ REPOSITORY: "o/r" })).toMatch(/^listing \S*api /u);
    expect(ghGreenPushRuns({ REPOSITORY: "o/r" })).toEndWith(
      [
        "api --method GET repos/o/r/actions/workflows/quality.yml/runs",
        "-f branch=main -f event=push -f status=success -f per_page=20",
      ].join(" "),
    );
    // An answer that is not JSON is a failed lookup, never a SHA.
    expect(() => ghLastGreenPush({ REPOSITORY: "o/r" })).toThrow(SyntaxError);
    process.env["FAKE_GH"] = "fail";
    expect(() => ghLastGreenPush({ REPOSITORY: "o/r" })).toThrow("Command failed");
  });
});

/** A Quality run as the Actions API lists it; the defaults are a successful push on the integration branch. */
const runOf = (head_sha: string, extra: Record<string, unknown> = {}) => ({
  head_sha,
  conclusion: "success",
  event: "push",
  head_branch: "main",
  status: "completed",
  ...extra,
});

/** ghLastGreenPush with the stand-in gh (inside withFakeGh) answering `body` as JSON. */
function newest(body: unknown): string {
  process.env["FAKE_GH"] = `stdout:${JSON.stringify(body)}`;
  return ghLastGreenPush({ REPOSITORY: "o/r" });
}

test("planning#271 the anchor is the newest listed run that is a successful push on the branch, whatever the API filtered", async () => {
  const mixed = [
    runOf("1".repeat(40), { conclusion: "failure" }),
    runOf("2".repeat(40), { conclusion: null, status: "in_progress" }),
    runOf("3".repeat(40), { event: "workflow_dispatch" }),
    runOf("4".repeat(40), { event: "pull_request" }),
    runOf("5".repeat(40), { head_branch: "feature/metro-rebuild" }),
    runOf(GREEN),
    runOf("6".repeat(40)),
  ];
  // One stand-in for every answer: creating one copies node, which is slow on a loaded runner.
  await withFakeGh(() => {
    expect(newest({ total_count: mixed.length, workflow_runs: mixed })).toBe(GREEN);
    expect(newest({ total_count: 0, workflow_runs: [] })).toBe("");
    expect(newest({ workflow_runs: mixed.slice(0, 5) })).toBe("");
    // A matching run without a string head is no anchor.
    expect(newest({ workflow_runs: [runOf(GREEN, { head_sha: 7 })] })).toBe("");
    for (const body of [{}, { workflow_runs: {} }, mixed, null])
      expect(() => newest(body), JSON.stringify(body)).toThrow(
        "the runs answer has no workflow_runs list",
      );
  });
});

test("planning#271 each push fallback logs its fixed reason, never the error's message", () => {
  const secret = "https://api.example.test/token-scope";
  const cases: [Partial<RangeDeps>, string][] = [
    [
      {
        lastGreenPush: () => {
          throw new Error(secret);
        },
      },
      FALLBACK.lookupFailed,
    ],
    [{ lastGreenPush: () => "" }, FALLBACK.noGreenRun],
    [{ lastGreenPush: () => "listing api" }, FALLBACK.noGreenRun],
    [{ isAncestor: () => false }, FALLBACK.notAncestor],
    [
      {
        isAncestor: () => {
          throw new Error(secret);
        },
      },
      FALLBACK.ancestryFailed,
    ],
    [
      {
        changedPaths: () => {
          throw new Error(secret);
        },
      },
      FALLBACK.diffFailed,
    ],
  ];
  for (const [extra, reason] of cases) {
    const logs: string[] = [];
    const docs = deps(["README.md"], { ...extra, log: (message) => logs.push(message) });
    expect(productFor(push, docs), reason).toBe(true);
    expect(logs, reason).toEqual([reason]);
    expect(logs.join("\n"), reason).not.toContain(secret);
  }
  // A filtered range that succeeds, a pull request and an unfiltered event log nothing.
  for (const env of [push, pr, { ...push, REF: "refs/heads/feature/metro-rebuild" }]) {
    const logs: string[] = [];
    const docs = deps(["README.md"], { log: (message) => logs.push(message) });
    productFor(env, docs);
    expect(logs).toEqual([]);
  }
  // A pull request whose diff fails logs the diff reason too.
  const logs: string[] = [];
  productFor(
    pr,
    deps([], { changedPaths: fails("git diff"), log: (message) => logs.push(message) }),
  );
  expect(logs).toEqual([FALLBACK.diffFailed]);
});

function run(
  paths: string[],
  env: Record<string, string | undefined> = pr,
  lastGreenPush: () => string = () => GREEN,
) {
  const dir = mkdtempSync(join(tmpdir(), "changed-files-"));
  try {
    const output = join(dir, "out");
    writeFileSync(output, "");
    const logs: string[] = [];
    changedFilesMain(
      { ...env, GITHUB_OUTPUT: output },
      {
        changedPaths: () => paths,
        lastGreenPush,
        isAncestor: () => true,
        log: (m) => logs.push(m),
      },
    );
    return readFileSync(output, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test("planning#328 main appends product to GITHUB_OUTPUT", () => {
  expect(run(["README.md"])).toBe("product=false\n");
  expect(run(["scripts/ci/ci-results.ts", ".vscode/settings.json"])).toBe("product=false\n");
  expect(run(["README.md", "package.json"])).toBe("product=true\n");
  // planning#260, planning#282: a push to the integration branch main is filtered; any other push is not.
  expect(run(["README.md"], push)).toBe("product=false\n");
  expect(run(["README.md"], { ...push, REF: "refs/heads/feature/metro-rebuild" })).toBe(
    "product=true\n",
  );
});
test("planning#260 main looks the green run up once", () => {
  let calls = 0;
  const once = () => {
    calls++;
    return GREEN;
  };
  expect(run(["README.md"], push, once)).toBe("product=false\n");
  expect(calls).toBe(1);
});
test("planning#271 main logs a fallback reason once, before the output", () => {
  const logs: string[] = [];
  changedFilesMain(push, {
    changedPaths: () => ["README.md"],
    lastGreenPush: fails("gh api"),
    isAncestor: () => true,
    log: (message) => logs.push(message),
  });
  expect(logs).toEqual([FALLBACK.lookupFailed, "product=true"]);
});
test("METRO-62 with no GITHUB_OUTPUT the default reader fails safe on missing commits and prints the value", () => {
  const spy = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    changedFilesMain(pr);
    expect(spy).toHaveBeenCalledWith("product=true");
    spy.mockClear();
    // planning#260: the default push lookup refuses a missing REPOSITORY before calling gh, so everything runs.
    changedFilesMain(push);
    expect(spy).toHaveBeenCalledWith("product=true");
  } finally {
    spy.mockRestore();
  }
});

test("METRO-134 the git subprocess never receives the GitHub token or GIT_* redirects", () => {
  expect(
    gitProcessEnv({
      GH_TOKEN: "secret",
      GITHUB_TOKEN: "secret",
      GIT_DIR: "x",
      PATH: "p",
      HOME: "h",
      EMPTY: undefined,
    }),
  ).toEqual({ PATH: "p", HOME: "h" });
});

test("METRO-36 a rename lists both paths, so the old path counts; a bad range fails", () => {
  expect(() => gitChangedPaths(BASE, BASE)).toThrow("git diff failed");
  const dir = mkdtempSync(join(tmpdir(), "metro-rename-"));
  try {
    const git = (...args: string[]): string =>
      execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: cleanGitEnv() }).trim();
    git("init", "-q");
    git("config", "user.email", "test@example.com");
    git("config", "user.name", "Test");
    git("config", "commit.gpgsign", "false");
    mkdirSync(join(dir, "scripts"));
    writeFileSync(join(dir, "scripts", "x.ts"), "export const answer = 42;\n".repeat(20));
    git("add", "scripts/x.ts");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    mkdirSync(join(dir, "docs"));
    git("mv", "scripts/x.ts", "docs/x.md");
    git("commit", "-q", "-m", "rename");
    const head = git("rev-parse", "HEAD");
    const paths = gitChangedPaths(base, head, dir);
    expect(new Set(paths)).toEqual(new Set(["docs/x.md", "scripts/x.ts"]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
