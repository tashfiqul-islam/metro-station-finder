import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { changedFilesMain, docsOnlyFor, webFor } from "./changed-files";

const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const pr = { EVENT_NAME: "pull_request", BASE_SHA: BASE, HEAD_SHA: HEAD };
/** planning#260: a push to the integration branch, `before` and `after` in BASE_SHA and HEAD_SHA. */
const push = { ...pr, EVENT_NAME: "push", REF: "refs/heads/feature/metro-rebuild" };
const ZERO = "0".repeat(40);
/** The environments that are not a readable filtered range: other events or refs, no event, bad or missing ids. */
const unsafe: Record<string, string | undefined>[] = [
  { ...pr, EVENT_NAME: "push" },
  { ...push, REF: "refs/heads/main" },
  { ...push, REF: "refs/heads/feature/metro-rebuild-2" },
  { ...push, REF: "refs/tags/feature/metro-rebuild" },
  { ...push, REF: "feature/metro-rebuild" },
  { ...push, REF: "" },
  { ...push, BASE_SHA: ZERO },
  { ...push, HEAD_SHA: ZERO },
  { ...push, BASE_SHA: "" },
  { ...pr, BASE_SHA: ZERO },
  { ...pr, EVENT_NAME: "workflow_dispatch", REF: "refs/heads/feature/metro-rebuild" },
  { ...pr, EVENT_NAME: "workflow_dispatch" },
  { ...pr, EVENT_NAME: "merge_group" },
  { ...pr, EVENT_NAME: "" },
  { BASE_SHA: BASE, HEAD_SHA: HEAD },
  { ...pr, BASE_SHA: "main" },
  { EVENT_NAME: "pull_request" },
];
const gitFails = (): string[] => {
  throw new Error("git diff failed");
};

function decide(paths: readonly string[], env: Record<string, string | undefined> = pr) {
  return docsOnlyFor(env, () => [...paths]);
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
test("METRO-62 anything but a readable pull request range fails safe as not docs-only", () => {
  for (const env of unsafe) expect(decide(["README.md"], env), JSON.stringify(env)).toBe(false);
  expect(docsOnlyFor(pr, gitFails)).toBe(false);
});

function web(paths: readonly string[], env: Record<string, string | undefined> = pr) {
  return webFor(env, () => [...paths]);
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
  expect(webFor(pr, gitFails)).toBe(true);
});

test("planning#260 a push to the integration branch is classified like a pull request, over before...after", () => {
  const seen: string[][] = [];
  const reader = (paths: string[]) => (base: string, head: string) => {
    seen.push([base, head]);
    return paths;
  };
  expect(docsOnlyFor(push, reader(["README.md", "docs/agents/testing.md"]))).toBe(true);
  expect(webFor(push, reader(["README.md", "docs/agents/testing.md"]))).toBe(false);
  expect(docsOnlyFor(push, reader(["scripts/ci/ci-results.ts"]))).toBe(false);
  expect(webFor(push, reader(["scripts/ci/ci-results.ts"]))).toBe(false);
  for (const path of ["apps/web/src/main.tsx", "e2e/smoke.spec.ts", "playwright.config.ts"])
    expect(webFor(push, reader(["README.md", path])), path).toBe(true);
  expect(seen.every(([base, head]) => base === BASE && head === HEAD)).toBe(true);
  // Doubt on a push runs everything, as on a pull request.
  expect(web([], push)).toBe(true);
  expect(decide([], push)).toBe(false);
  expect(webFor(push, gitFails)).toBe(true);
  expect(docsOnlyFor(push, gitFails)).toBe(false);
});

function run(paths: string[], env: Record<string, string | undefined> = pr) {
  const dir = mkdtempSync(join(tmpdir(), "changed-files-"));
  try {
    const output = join(dir, "out");
    writeFileSync(output, "");
    const logs: string[] = [];
    changedFilesMain(
      { ...env, GITHUB_OUTPUT: output },
      { changedPaths: () => paths, log: (m) => logs.push(m) },
    );
    return readFileSync(output, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test("METRO-62 main appends docs_only and web to GITHUB_OUTPUT", () => {
  expect(run(["README.md"])).toBe("docs_only=true\nweb=false\n");
  expect(run(["README.md", "package.json"])).toBe("docs_only=false\nweb=true\n");
  expect(run(["scripts/ci/ci-results.ts"])).toBe("docs_only=false\nweb=false\n");
  // planning#260: an integration-branch push is filtered; a push to main is not.
  expect(run(["README.md"], push)).toBe("docs_only=true\nweb=false\n");
  expect(run(["README.md"], { ...push, REF: "refs/heads/main" })).toBe(
    "docs_only=false\nweb=true\n",
  );
});
test("METRO-62 with no GITHUB_OUTPUT the default reader fails safe on missing commits and prints the values", () => {
  const spy = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    changedFilesMain(pr);
    expect(spy).toHaveBeenCalledWith("docs_only=false");
    expect(spy).toHaveBeenCalledWith("web=true");
  } finally {
    spy.mockRestore();
  }
});
