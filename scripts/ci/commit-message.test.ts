import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { cleanGitEnv } from "../lib/git-env";
import {
  commitMessageMain,
  validateMessage,
  validateRange,
  validateSubject,
} from "./commit-message";

test("conventional and Git-generated subjects pass", () => {
  for (const subject of [
    "feat(core): add x",
    "fix: handle empty list",
    "feat!: drop legacy route",
    "refactor(web)!: rename prop",
    "docs: correct guide",
    "test: add case",
    "chore: bump",
    "perf: faster scan",
    "ci: cache bun",
    "style: format",
    "build: pin tool",
    "revert: undo change",
    "Merge pull request #17 from owner/ticket/branch",
    "Merge branch 'a' into b",
    'Revert "feat: add x"',
  ])
    expect(validateSubject(subject), subject).toBeNull();
});

test("any other subject is rejected", () => {
  for (const subject of [
    "update stuff",
    "Feat: capitalised type",
    "feat add x",
    "feat:no space",
    "feat(): empty scope",
    "unknown(core): add x",
    "feat: ",
    "",
    "WIP",
  ])
    expect(validateSubject(subject), subject).not.toBeNull();
});

test("message validation uses the first non-comment line and allows a body", () => {
  expect(
    validateMessage("# comment\nfeat(core): add x\n\nBody text.\n\nCo-Authored-By: A <a@b.c>\n"),
  ).toBeNull();
  expect(validateMessage("update stuff\n\nfeat: body line does not count\n")).not.toBeNull();
  expect(validateMessage("# only comments\n")).not.toBeNull();
});

const agentTrailer = "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>";
const signedBy = (value: string) => `feat: add x\n\nSigned-off-by: ${value}\n`;

test("accepts the agent Co-Authored-By trailer and a Signed-off-by from a person or an ordinary bot", () => {
  expect(validateMessage(`feat: add x\n\nBody.\n\n${agentTrailer}\n`)).toBeNull();
  expect(
    validateMessage(
      `feat: add x\n\nBody.\n\n${agentTrailer}\nSigned-off-by: Alice Human <alice@example.com>\n`,
    ),
  ).toBeNull();
  for (const value of [
    "Claude Monet <claude@example.org>",
    "Alice <alice@notanthropic.com>",
    "Alice <noreply@anthropic.com.evil.example>",
    "Alice <12345+claude@users.noreply.github.com>",
    "renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>",
    "No email at all",
  ])
    expect(validateMessage(signedBy(value)), value).toBeNull();
});

test("rejects a Signed-off-by with an agent email, whatever the name, in loose, folded and CRLF final paragraphs", () => {
  for (const value of [
    "Alice <NoReply@Anthropic.com>",
    "claude[bot] <209825114+claude[bot]@users.noreply.github.com>",
    "Copilot <198982749+Copilot@users.noreply.github.com>",
    "copilot-swe-agent[bot] <198982749+copilot-swe-agent[bot]@users.noreply.github.com>",
  ])
    expect(validateMessage(signedBy(value)), value).toContain(
      "docs/agents/workflow.md#attribution",
    );
  const agent = "Signed-off-by: Claude <noreply@anthropic.com>";
  const cases = {
    "prose line in the same paragraph": `feat: add x\n\nReviewed locally\n${agent}\n`,
    "no space after the colon": "feat: add x\n\nSigned-off-by:Claude <noreply@anthropic.com>\n",
    "mixed-case key": "feat: add x\n\nsIgNeD-oFf-By: Claude <noreply@anthropic.com>\n",
    "space before the colon": "feat: add x\n\nSigned-off-by : Claude <noreply@anthropic.com>\n",
    "CRLF message":
      "feat: add x\r\n\r\nBody.\r\n\r\nSigned-off-by: Claude <noreply@anthropic.com>\r\n",
    "folded line": "feat: add x\n\nSigned-off-by: Claude\n <noreply@anthropic.com>\n",
    "after a comment line": `feat: add x\n\n# note\n${agent}\n`,
  };
  for (const [name, message] of Object.entries(cases))
    expect(validateMessage(message), name).toContain("Signed-off-by");
});

test("ignores trailer-like text outside the final trailer block and comments", () => {
  for (const message of [
    "feat: add x\n\nSigned-off-by: Claude <c@example.com> is forbidden.\n\nMore prose.\n",
    "feat: add x\n\nBody.\n\n# Signed-off-by: Claude <c@example.com>\n",
    "feat: Signed-off-by: Claude <noreply@anthropic.com>",
    // Only the last paragraph is scanned.
    "feat: add x\n\nSigned-off-by: Claude <noreply@anthropic.com>\n\nTrailing prose paragraph.\n",
  ])
    expect(validateMessage(message), message).toBeNull();
});

const env = () => ({ ...cleanGitEnv(), HK_MISE: "0" });

/** A disposable repository with one base commit and a copy of the script. */
async function repo() {
  const root = await mkdtemp(join(tmpdir(), "metro-commitmsg-"));
  const run = (args: string[]) => Bun.spawnSync(args, { cwd: root, env: env() });
  const ok = (args: string[]) => {
    const result = run(args);
    if (result.exitCode !== 0)
      throw new Error(`${args.join(" ")}: ${result.stdout.toString()}${result.stderr.toString()}`);
    return result.stdout.toString();
  };
  ok(["git", "init", "-b", "main"]);
  ok(["git", "config", "user.email", "fixture@example.invalid"]);
  ok(["git", "config", "user.name", "Commit fixture"]);
  ok(["git", "config", "core.autocrlf", "false"]);
  // Only this disposable repository disables signing; real commits remain signed.
  ok(["git", "config", "commit.gpgsign", "false"]);
  await mkdir(join(root, "scripts", "ci"), { recursive: true });
  await mkdir(join(root, "scripts", "lib"), { recursive: true });
  for (const file of ["ci/commit-message.ts", "lib/git-env.ts"])
    await copyFile(resolve("scripts", file), join(root, "scripts", file));
  await writeFile(join(root, "a.txt"), "1\n");
  ok(["git", "add", "."]);
  ok(["git", "commit", "-m", "feat: base"]);
  return { root, run, ok };
}

test("range mode fails on a bad subject, an agent Signed-off-by, a bad range or an oversized read", async () => {
  const { root, run, ok } = await repo();
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const check = (range: string) => commitMessageMain(["--range", range], root);
  try {
    const base = ok(["git", "rev-parse", "HEAD"]).trim();
    // A 16-byte read limit stands in for the real 64 MiB one.
    expect(() => validateRange(base, root, 16)).toThrow(/exceed the 64 MiB read limit/u);
    expect(() => validateRange("no-such-ref..HEAD", root, 1024)).toThrow(/no-such-ref/u);
    expect(check("HEAD..HEAD")).toBe(0);
    expect(check("nope..HEAD")).toBe(1);
    await writeFile(join(root, "a.txt"), "2\n");
    ok(["git", "commit", "-am", "fix(core): good one", "-m", agentTrailer]);
    expect(check(`${base}..HEAD`)).toBe(0);
    await writeFile(join(root, "a.txt"), "3\n");
    await writeFile(
      join(root, "msg.txt"),
      "fix: crlf\r\n\r\nBody.\r\n\r\nSigned-off-by: Claude <noreply@anthropic.com>\r\n",
    );
    ok(["git", "commit", "-a", "--cleanup=verbatim", "-F", "msg.txt"]);
    await writeFile(join(root, "a.txt"), "4\n");
    ok(["git", "commit", "-am", "update stuff"]);
    error.mockClear();
    expect(check(`${base}..HEAD`)).toBe(1);
    expect(error.mock.calls.flat().join("\n")).toMatch(/update stuff[^]*Signed-off-by/u);
    // Once as the process CI starts: the exit code must reach the shell.
    const ci = run(["node", "scripts/ci/commit-message.ts", "--range", `${base}..HEAD`]);
    expect(ci.stderr.toString()).toContain("update stuff");
    expect(ci.exitCode).toBe(1);
  } finally {
    error.mockRestore();
    await rm(root, { recursive: true, force: true });
  }
}, 60000);

test("file mode reads one message, and any other call is a usage error", async () => {
  const dir = await mkdtemp(join(tmpdir(), "metro-commitmsg-"));
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  try {
    const file = join(dir, "MSG");
    await writeFile(file, "feat: add x\n");
    expect(commitMessageMain([file])).toBe(0);
    await writeFile(file, "update stuff\n");
    expect(commitMessageMain([file])).toBe(1);
    for (const args of [[], ["--range"], ["--other", "x"]])
      expect(commitMessageMain(args), args.join(" ")).toBe(1);
    expect(error).toHaveBeenLastCalledWith(expect.stringContaining("Usage: commit-message.ts"));
  } finally {
    error.mockRestore();
    await rm(dir, { recursive: true, force: true });
  }
});

test("the installed commit-msg hook rejects a bad subject, keeps the index and accepts a merge", async () => {
  const { root, run, ok } = await repo();
  try {
    ok(["git", "switch", "-c", "side"]);
    await writeFile(join(root, "b.txt"), "b\n");
    ok(["git", "add", "."]);
    ok(["git", "commit", "-m", "feat: side"]);
    ok(["git", "switch", "main"]);
    await copyFile(resolve("hk.pkl"), join(root, "hk.pkl"));
    await writeFile(
      join(root, "package.json"),
      JSON.stringify({ scripts: { "check:fast": "node -e 0" } }),
    );
    ok(["git", "add", "."]);
    ok(["git", "commit", "-m", "feat: baseline before hooks"]);
    ok(["hk", "install"]);
    await writeFile(join(root, "a.txt"), "2\n");
    ok(["git", "add", "a.txt"]);
    const before = ok(["git", "diff", "--cached", "--name-status"]);
    expect(run(["git", "commit", "-m", "update stuff"]).exitCode).not.toBe(0);
    expect(ok(["git", "diff", "--cached", "--name-status"])).toBe(before);
    expect(ok(["git", "log", "-1", "--format=%s"]).trim()).toBe("feat: baseline before hooks");
    ok(["git", "commit", "-m", "feat(core): add x"]);
    expect(ok(["git", "log", "-1", "--format=%s"]).trim()).toBe("feat(core): add x");
    expect(run(["git", "merge", "--no-ff", "side"]).exitCode).toBe(0);
    expect(ok(["git", "log", "-1", "--format=%s"])).toContain("Merge branch 'side'");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 120000);
