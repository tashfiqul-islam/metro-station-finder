import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { withFakeGh } from "../lib/fake-gh";
import { cleanGitEnv } from "../lib/git-env";
import {
  changedFilesMain,
  type Deps,
  FALLBACK,
  ghGreenPushRuns,
  ghLastGreenPush,
  gitChangedPaths,
  gitIsAncestor,
  gitProcessEnv,
  isProductChange,
  productFor,
  touchesProductCode,
} from "./changed-files";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
/** planning#260: head of the last successful Quality push run, the start of a push's range. */
const GREEN = "c".repeat(40);
const ZERO = "0".repeat(40);
const pr = { EVENT_NAME: "pull_request", BASE_SHA: BASE, HEAD_SHA: HEAD };
/** planning#260, planning#282: a push to `main`; `after` is HEAD_SHA, BASE_SHA is not used. */
const push = { EVENT_NAME: "push", REF: "refs/heads/main", HEAD_SHA: HEAD };
const fails = (what: string) => (): never => {
  throw new Error(`${what} failed`);
};

/** Dependencies over a fixed change list; the push lookup finds GREEN, an ancestor of every head. */
function deps(paths: readonly string[], extra: Partial<Deps> = {}): Deps {
  return {
    changedPaths: () => [...paths],
    lastGreenPush: () => GREEN,
    isAncestor: () => true,
    log: () => {},
    ...extra,
  };
}

const product = (paths: readonly string[], env: Record<string, string | undefined> = pr) =>
  productFor(env, deps(paths));

test("planning#328 docs, scripts, GitHub and agent settings, root markdown and tool config are not product", () => {
  const paths = [
    "README.md AGENTS.md docs/agents/testing.md docs/diagram.png docs/agents/skills.lock.json",
    "scripts/ci/ci-results.ts scripts/ci/install-playwright.test.ts scripts/gates/links.ts scripts/release/preview.ts",
    ".github/workflows/reviewer-record.yml .github/CODEOWNERS",
    ".github/workflows/codeql.yml .github/renovate.json5 .claude/agents/independent-reviewer.md",
    ".vscode/settings.json .vscode/extensions.json .editorconfig .gitignore .oxlintrc.json",
    ".oxfmtrc.json .dependency-cruiser.mts knip.json hk.pkl .mise/locks/x LICENSE",
    "vitest.config.ts vitest.shared.ts",
  ];
  for (const path of paths.join(" ").split(" "))
    expect(product(["README.md", path]), path).toBe(false);
});

test("planning#328 anything that can change what ships or what the browser jobs run is product", () => {
  const paths = [
    "apps/web/src/main.tsx apps/web/docs/x.md apps/api/src/app.ts packages/core/README.md",
    "e2e/fare.e2e.ts scripts/build/prerender.ts scripts/smoke/smoke-port.ts scripts/lib/guards.ts",
    "scripts/ci/install-playwright.ts scripts/gates/bundle.ts scripts/gates/bundle-budget.ts",
    ".github/workflows/quality.yml playwright.config.ts package.json bun.lock bunfig.toml",
    "mise.toml mise.lock .mise/config.toml tsconfig.json tsconfig.base.json tsconfig.e2e.json vite.config.ts",
    "wrangler.jsonc",
    // Not on the allow-list: unknown paths and `..` paths run everything.
    ".vscode/tasks.json .vscode/launch.json .gitattributes new-root-file.ts e2e docs/../apps/web/x.ts ../README.md",
  ];
  for (const path of paths.join(" ").split(" "))
    expect(product(["README.md", path]), path).toBe(true);
  expect(isProductChange([])).toBe(true);
  // An empty diff through the full path is doubt too; a list of only non-product paths is not product.
  expect(product([])).toBe(true);
  expect(isProductChange(["docs/a.md", "scripts/x.ts", ".github/workflows/x.yml"])).toBe(false);
});

test("planning#328 anything but a readable filtered range runs everything", () => {
  for (const env of [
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
    { ...pr, BASE_SHA: "main" },
    { ...pr, EVENT_NAME: "workflow_dispatch", REF: "refs/heads/main" },
    { ...pr, EVENT_NAME: "merge_group" },
    { ...pr, EVENT_NAME: "workflow_dispatch" },
    { ...pr, EVENT_NAME: "" },
    { BASE_SHA: BASE, HEAD_SHA: HEAD },
    { EVENT_NAME: "pull_request" },
  ])
    expect(product(["README.md"], env), JSON.stringify(env)).toBe(true);
});

test("planning#328 the Reviewer record classifier is apps, packages and e2e; an empty change counts", () => {
  for (const path of ["apps/web/x.ts", "packages/core/README.md", "e2e/a.e2e.ts", "docs/../apps/x"])
    expect(touchesProductCode(["docs/a.md", path]), path).toBe(true);
  expect(touchesProductCode([])).toBe(true);
  for (const path of ["scripts/build/x.ts", "bun.lock", "package.json", "apps", "xapps/a.ts"])
    expect(touchesProductCode([path]), path).toBe(false);
});

test("planning#260 a push is classified from the last green push run's head to after, never from before", () => {
  const ranges: string[] = [];
  const tracked = (paths: string[]) =>
    deps(paths, {
      changedPaths: (base, head) => (ranges.push(`${base}..${head}`), paths),
      isAncestor: (ancestor, head) => (ranges.push(`${ancestor}..${head}`), true),
    });
  // A BASE_SHA (the push's `before`) is ignored: the range starts at the green head.
  const env = { ...push, BASE_SHA: BASE };
  expect(productFor(env, tracked(["README.md", "scripts/ci/ci-results.ts"]))).toBe(false);
  expect(productFor(env, tracked(["README.md", "apps/web/src/main.tsx"]))).toBe(true);
  expect(new Set(ranges)).toEqual(new Set([`${GREEN}..${HEAD}`]));
  // An empty diff (the green head is `after` itself) runs everything.
  expect(product([], push)).toBe(true);
  // A pull request never looks up push runs.
  expect(
    productFor(pr, deps(["README.md"], { lastGreenPush: fails("x"), isAncestor: fails("y") })),
  ).toBe(false);
});

test("planning#260 planning#271 each fallback runs everything and logs its fixed reason, never the error's message", () => {
  const secret = "https://api.example.test/token-scope";
  const leak = (): never => {
    throw new Error(secret);
  };
  const cases: [Record<string, string>, Partial<Deps>, string][] = [
    [push, { lastGreenPush: leak }, FALLBACK.lookupFailed],
    ...["", ZERO, "listing api", GREEN.toUpperCase(), `${GREEN}\n${GREEN}`].map(
      (sha): [Record<string, string>, Partial<Deps>, string] => [
        push,
        { lastGreenPush: () => sha },
        FALLBACK.noGreenRun,
      ],
    ),
    [push, { isAncestor: () => false }, FALLBACK.notAncestor],
    [push, { isAncestor: leak }, FALLBACK.ancestryFailed],
    [push, { changedPaths: leak }, FALLBACK.diffFailed],
    [pr, { changedPaths: leak }, FALLBACK.diffFailed],
  ];
  for (const [env, extra, reason] of cases) {
    const logs: string[] = [];
    expect(
      productFor(env, deps(["README.md"], { ...extra, log: (m) => logs.push(m) })),
      reason,
    ).toBe(true);
    expect(logs, reason).toEqual([reason]);
  }
  // A filtered range that succeeds, a pull request and an unfiltered event log nothing.
  for (const env of [push, pr, { ...push, REF: "refs/heads/feature/metro-rebuild" }]) {
    const logs: string[] = [];
    productFor(env, deps(["README.md"], { log: (m) => logs.push(m) }));
    expect(logs).toEqual([]);
  }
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

/** A Quality run as the Actions API lists it; the defaults are a successful push on `main`. */
const runOf = (head_sha: unknown, extra: Record<string, unknown> = {}) => ({
  head_sha,
  conclusion: "success",
  event: "push",
  head_branch: "main",
  ...extra,
});

/** ghLastGreenPush with the stand-in gh (inside withFakeGh) answering `body` as JSON. */
function newest(body: unknown): string {
  process.env["FAKE_GH"] = `stdout:${JSON.stringify(body)}`;
  return ghLastGreenPush({ REPOSITORY: "o/r" });
}

test("planning#260 planning#271 the anchor is the newest listed successful push on main, whatever the API filtered", async () => {
  expect(() => ghGreenPushRuns({ REPOSITORY: "o/r; rm" })).toThrow("REPOSITORY is not owner/name");
  expect(() => ghLastGreenPush({})).toThrow("REPOSITORY is not owner/name");
  const mixed = [
    runOf("1".repeat(40), { conclusion: "failure" }),
    runOf("2".repeat(40), { conclusion: null }),
    runOf("3".repeat(40), { event: "workflow_dispatch" }),
    runOf("4".repeat(40), { event: "pull_request" }),
    runOf("5".repeat(40), { head_branch: "feature/metro-rebuild" }),
    runOf(GREEN),
    runOf("6".repeat(40)),
  ];
  // One stand-in for every answer: creating one copies node, which is slow on a loaded runner.
  await withFakeGh(() => {
    // The stand-in gh prints its arguments (the first resolved as a path, so only the rest is compared).
    expect(ghGreenPushRuns({ REPOSITORY: "o/r" })).toEndWith(
      "api --method GET repos/o/r/actions/workflows/quality.yml/runs -f branch=main -f event=push -f status=success -f per_page=20",
    );
    // An answer that is not JSON is a failed lookup, never a SHA.
    expect(() => ghLastGreenPush({ REPOSITORY: "o/r" })).toThrow(SyntaxError);
    expect(newest({ workflow_runs: mixed })).toBe(GREEN);
    expect(newest({ workflow_runs: mixed.slice(0, 5) })).toBe("");
    expect(newest({ workflow_runs: [runOf(7)] })).toBe("");
    for (const body of [{}, { workflow_runs: {} }, mixed, null])
      expect(() => newest(body), JSON.stringify(body)).toThrow("no workflow_runs list");
    process.env["FAKE_GH"] = "fail";
    expect(() => ghLastGreenPush({ REPOSITORY: "o/r" })).toThrow("Command failed");
  });
});

test("planning#328 planning#260 planning#271 main appends product to GITHUB_OUTPUT after one lookup and any fallback reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "changed-files-"));
  const output = join(dir, "out");
  const run = (paths: string[], env: Record<string, string>, extra: Partial<Deps> = {}) => {
    const logs: string[] = [];
    writeFileSync(output, "");
    changedFilesMain(
      { ...env, GITHUB_OUTPUT: output },
      deps(paths, { log: (m) => logs.push(m), ...extra }),
    );
    return [readFileSync(output, "utf8"), ...logs];
  };
  try {
    expect(run(["README.md", "scripts/ci/ci-results.ts"], pr)).toEqual([
      "product=false\n",
      "product=false",
    ]);
    expect(run(["README.md", "package.json"], pr)[0]).toBe("product=true\n");
    let lookups = 0;
    expect(run(["README.md"], push, { lastGreenPush: () => (lookups++, GREEN) })[0]).toBe(
      "product=false\n",
    );
    expect(lookups).toBe(1);
    expect(run(["README.md"], push, { lastGreenPush: fails("gh api") })).toEqual([
      "product=true\n",
      FALLBACK.lookupFailed,
      "product=true",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("METRO-62 with no GITHUB_OUTPUT the default reader fails safe on missing commits and prints the value", () => {
  const spy = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    changedFilesMain(pr);
    expect(spy).toHaveBeenLastCalledWith("product=true");
    // planning#260: the default push lookup refuses a missing REPOSITORY before calling gh, so everything runs.
    changedFilesMain(push);
    expect(spy).toHaveBeenLastCalledWith("product=true");
  } finally {
    spy.mockRestore();
  }
});

test("METRO-134 the git subprocess never receives the GitHub token or GIT_* redirects", () => {
  const env = { GH_TOKEN: "s", GITHUB_TOKEN: "s", GIT_DIR: "x", PATH: "p", EMPTY: undefined };
  expect(gitProcessEnv(env)).toEqual({ PATH: "p" });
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
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "scripts", "x.ts"), "export const answer = 42;\n".repeat(20));
    git("add", "scripts/x.ts");
    git("commit", "-q", "-m", "base");
    const base = git("rev-parse", "HEAD");
    git("mv", "scripts/x.ts", "docs/x.md");
    git("commit", "-q", "-m", "rename");
    const paths = gitChangedPaths(base, git("rev-parse", "HEAD"), dir);
    expect(new Set(paths)).toEqual(new Set(["docs/x.md", "scripts/x.ts"]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
