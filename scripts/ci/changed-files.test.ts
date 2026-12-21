import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withFakeGh } from "../lib/fake-gh";
import { cleanGitEnv } from "../lib/git-env";
import {
  changedFilesMain,
  docsOnlyFor,
  editorOnlyFor,
  FALLBACK,
  ghGreenPushRuns,
  ghLastGreenPush,
  gitChangedPaths,
  gitIsAncestor,
  gitProcessEnv,
  isDocsOnly,
  type RangeDeps,
  webFor,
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

function decide(paths: readonly string[], env: Record<string, string | undefined> = pr) {
  return docsOnlyFor(env, deps(paths));
}

test("METRO-62 markdown at the root and under docs/ is docs-only", () => {
  expect(decide(["README.md", "docs/agents/quality-gates.md", "docs/a/b/c.md"])).toBe(true);
});
test("METRO-62 any code, config, nested README, hidden or odd path makes the change not docs-only", () => {
  for (const path of [
    "apps/web/src/main.tsx",
    ".github/workflows/quality.yml",
    "scripts/ci/ci-results.ts",
    "package.json",
    "bun.lock",
    "hk.pkl",
    ".claude/settings.json",
    ".github/CODEOWNERS",
    "docs/agents/skills.lock.json",
    "docs/diagram.png",
    "LICENSE",
    "packages/core/README.md",
    "apps/web/docs/x.md",
    ".github/workflows/notes.md",
    ".github/pull_request_template.md",
    "docs/FOO.MD",
    "docs/../scripts/x.md",
    "../README.md",
    "docs\\x.md",
    "docs/x.md.ts",
    "docs/",
  ])
    expect(decide(["README.md", path]), path).toBe(false);
  expect(decide([])).toBe(false);
});
test("METRO-62 anything but a readable filtered range fails safe as not docs-only", () => {
  for (const env of unsafe) expect(decide(["README.md"], env), JSON.stringify(env)).toBe(false);
  expect(docsOnlyFor(pr, deps([], { changedPaths: fails("git diff") }))).toBe(false);
});

function editor(paths: readonly string[], env: Record<string, string | undefined> = pr) {
  return editorOnlyFor(env, deps(paths));
}

test("planning#318 a change only to VS Code settings, VS Code extensions or .editorconfig is editor-only", () => {
  expect(editor([".vscode/settings.json"])).toBe(true);
  expect(editor([".vscode/settings.json", ".vscode/extensions.json", ".editorconfig"])).toBe(true);
  expect(editor([".vscode/extensions.json"], push)).toBe(true);
});
test("planning#318 a mixed change, tasks.json, launch.json or a look-alike path is not editor-only", () => {
  for (const path of [
    ".vscode/tasks.json",
    ".vscode/launch.json",
    ".vscode/settings.json.bak",
    ".vscode/settings.jsonc",
    ".vscode/x/settings.json",
    "apps/web/.vscode/settings.json",
    "apps/web/.editorconfig",
    ".editorconfig.bak",
    "../.vscode/settings.json",
    ".vscode\\settings.json",
    "README.md",
    "package.json",
  ])
    expect(editor([".vscode/settings.json", path]), path).toBe(false);
  expect(editor([])).toBe(false);
});
test("planning#318 anything but a readable filtered range fails safe as not editor-only", () => {
  for (const env of unsafe)
    expect(editor([".vscode/settings.json"], env), JSON.stringify(env)).toBe(false);
  const logs: string[] = [];
  const failing = deps([], {
    changedPaths: fails("git diff"),
    log: (message) => logs.push(message),
  });
  expect(editorOnlyFor(pr, failing)).toBe(false);
  expect(logs).toEqual([FALLBACK.diffFailed]);
  expect(
    editorOnlyFor(push, deps([".vscode/settings.json"], { lastGreenPush: fails("gh api") })),
  ).toBe(false);
});

function web(paths: readonly string[], env: Record<string, string | undefined> = pr) {
  return webFor(env, deps(paths));
}

test("planning#212 the web app, API, e2e, packages, web dependencies and the smoke job's own code are web changes", () => {
  for (const path of [
    "apps/web/src/main.tsx",
    "apps/web",
    "apps/web/docs/x.md",
    "apps/api/src/app.ts",
    "e2e/smoke.spec.ts",
    "playwright.config.ts",
    "packages/core/README.md",
    "package.json",
    "bun.lock",
    "tsconfig.base.json",
    "scripts/ci/install-playwright.ts",
    "scripts/smoke/smoke-port.ts",
    ".github/workflows/quality.yml",
  ])
    expect(web(["README.md", "scripts/ci/ci-results.ts", path]), path).toBe(true);
});
test("planning#212 docs, other scripts, tool config and look-alike paths are not web changes", () => {
  for (const path of [
    "README.md",
    "docs/agents/testing.md",
    "scripts/ci/ci-results.ts",
    "scripts/ci/install-playwright.test.ts",
    "scripts/smoke-notes.md",
    ".github/workflows/quality.yml.bak",
    ".github/workflows/codeql.yml",
    "hk.pkl",
    "apps/webhook/x.ts",
    "e2e-notes.md",
    "playwright.config.ts.bak",
    "xpackages/a.ts",
    "package.json5",
  ])
    expect(web([path]), path).toBe(false);
});
test("planning#212 an empty diff, any other event, a bad commit id or a git failure runs the web tier", () => {
  expect(web([])).toBe(true);
  for (const env of unsafe) expect(web(["README.md"], env), JSON.stringify(env)).toBe(true);
  expect(webFor(pr, deps([], { changedPaths: fails("git diff") }))).toBe(true);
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
  expect(docsOnlyFor(env, tracked(["README.md", "docs/agents/testing.md"]))).toBe(true);
  expect(webFor(env, tracked(["README.md", "docs/agents/testing.md"]))).toBe(false);
  expect(docsOnlyFor(env, tracked(["scripts/ci/ci-results.ts"]))).toBe(false);
  expect(webFor(env, tracked(["scripts/ci/ci-results.ts"]))).toBe(false);
  for (const path of ["apps/web/src/main.tsx", "e2e/smoke.spec.ts", "playwright.config.ts"])
    expect(webFor(env, tracked(["README.md", path])), path).toBe(true);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every(([base, head]) => base === GREEN && head === HEAD)).toBe(true);
  expect(ancestry.every(([ancestor, head]) => ancestor === GREEN && head === HEAD)).toBe(true);
  // An empty diff (the green head is `after` itself) or a git failure runs everything.
  expect(web([], push)).toBe(true);
  expect(decide([], push)).toBe(false);
  expect(webFor(push, deps([], { changedPaths: fails("git diff") }))).toBe(true);
  expect(docsOnlyFor(push, deps([], { changedPaths: fails("git diff") }))).toBe(false);
});

test("planning#260 a failed, empty or malformed green-run lookup runs the full matrix on a push", () => {
  for (const lastGreenPush of [
    fails("gh api"),
    () => "",
    () => ZERO,
    () => "listing api",
    () => GREEN.toUpperCase(),
    () => `${GREEN}\n${GREEN}`,
  ]) {
    const docs = deps(["README.md"], { lastGreenPush });
    expect(webFor(push, docs), String(lastGreenPush)).toBe(true);
    expect(docsOnlyFor(push, docs), String(lastGreenPush)).toBe(false);
  }
});

test("planning#260 a green head that is not an ancestor of after, or an ancestry check that fails, runs everything", () => {
  for (const isAncestor of [() => false, fails("git merge-base")]) {
    const docs = deps(["README.md"], { isAncestor });
    expect(webFor(push, docs)).toBe(true);
    expect(docsOnlyFor(push, docs)).toBe(false);
  }
});

test("planning#260 a pull request never looks up push runs", () => {
  const docs = deps(["README.md"], {
    lastGreenPush: fails("lookup"),
    isAncestor: fails("ancestry"),
  });
  expect(docsOnlyFor(pr, docs)).toBe(true);
  expect(webFor(pr, docs)).toBe(false);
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
    expect(webFor(push, docs), reason).toBe(true);
    expect(docsOnlyFor(push, docs), reason).toBe(false);
    expect(logs, reason).toEqual([reason, reason]);
    expect(logs.join("\n"), reason).not.toContain(secret);
  }
  // A filtered range that succeeds, a pull request and an unfiltered event log nothing.
  for (const env of [push, pr, { ...push, REF: "refs/heads/feature/metro-rebuild" }]) {
    const logs: string[] = [];
    const docs = deps(["README.md"], { log: (message) => logs.push(message) });
    docsOnlyFor(env, docs);
    webFor(env, docs);
    expect(logs).toEqual([]);
  }
  // A pull request whose diff fails logs the diff reason too.
  const logs: string[] = [];
  webFor(pr, deps([], { changedPaths: fails("git diff"), log: (message) => logs.push(message) }));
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
test("METRO-62 main appends docs_only and web to GITHUB_OUTPUT", () => {
  expect(run(["README.md"])).toBe("docs_only=true\nweb=false\neditor_only=false\n");
  expect(run(["README.md", "package.json"])).toBe("docs_only=false\nweb=true\neditor_only=false\n");
  expect(run(["scripts/ci/ci-results.ts"])).toBe("docs_only=false\nweb=false\neditor_only=false\n");
  // planning#318: an editor-only change skips the build like docs, and the browser matrix like scripts.
  expect(run([".vscode/settings.json"])).toBe("docs_only=false\nweb=false\neditor_only=true\n");
  expect(run([".vscode/settings.json"], push)).toBe(
    "docs_only=false\nweb=false\neditor_only=true\n",
  );
  // planning#260, planning#282: a push to the integration branch main is filtered; any other push is not.
  expect(run(["README.md"], push)).toBe("docs_only=true\nweb=false\neditor_only=false\n");
  expect(run([".vscode/settings.json"], { ...push, REF: "refs/heads/feature/metro-rebuild" })).toBe(
    "docs_only=false\nweb=true\neditor_only=false\n",
  );
});
test("planning#260 main looks the green run up once, so both outputs classify the same range", () => {
  let calls = 0;
  const once = () => {
    calls++;
    return GREEN;
  };
  expect(run(["README.md"], push, once)).toBe("docs_only=true\nweb=false\neditor_only=false\n");
  expect(calls).toBe(1);
  let failures = 0;
  const failing = () => {
    failures++;
    throw new Error("gh api failed");
  };
  expect(run([".vscode/settings.json"], push, failing)).toBe(
    "docs_only=false\nweb=true\neditor_only=false\n",
  );
  expect(failures).toBe(1);
});
test("planning#271 main logs a fallback reason once, before the outputs", () => {
  const logs: string[] = [];
  changedFilesMain(push, {
    changedPaths: () => ["README.md"],
    lastGreenPush: fails("gh api"),
    isAncestor: () => true,
    log: (message) => logs.push(message),
  });
  expect(logs).toEqual([FALLBACK.lookupFailed, "docs_only=false", "web=true", "editor_only=false"]);
});
test("METRO-62 with no GITHUB_OUTPUT the default reader fails safe on missing commits and prints the values", () => {
  const spy = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    changedFilesMain(pr);
    expect(spy).toHaveBeenCalledWith("docs_only=false");
    expect(spy).toHaveBeenCalledWith("web=true");
    expect(spy).toHaveBeenCalledWith("editor_only=false");
    spy.mockClear();
    // planning#260: the default push lookup refuses a missing REPOSITORY before calling gh, so everything runs.
    changedFilesMain(push);
    expect(spy).toHaveBeenCalledWith("docs_only=false");
    expect(spy).toHaveBeenCalledWith("web=true");
    expect(spy).toHaveBeenCalledWith("editor_only=false");
  } finally {
    spy.mockRestore();
  }
});

test("METRO-36 only markdown under docs/ and at the root counts as documentation", () => {
  expect(isDocsOnly(["docs/a.md", "docs/x/y/b.md", "README.md", "AGENTS.md"])).toBe(true);
  for (const path of [
    ".claude/agents/independent-reviewer.md",
    ".github/pull_request_template.md",
    "docs/agents/skills.lock.json",
    "packages/a/README.md",
    "scripts/x.ts",
    "docs/../scripts/x.md",
    "docs\\a.md",
  ])
    expect(isDocsOnly([path]), path).toBe(false);
  expect(isDocsOnly([])).toBe(false);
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

test("METRO-36 a rename from code to docs lists both paths, so the deletion counts; a bad range fails", () => {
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
    expect(isDocsOnly(paths)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
