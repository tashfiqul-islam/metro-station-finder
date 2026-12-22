import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { cleanGitEnv } from "../lib/git-env";
import {
  gitArgs,
  objectSizes,
  planChunks,
  readChunk,
  stagingPath,
  type GitRunner,
} from "./secrets-index";

// METRO-28: the secret scan reads what the index holds (what the next commit would contain), never the working
// tree. Fixtures are disposable repositories in the OS temp directory, outside the workspace (planning#228).
const FAKE_TOKEN = ["gh", "p_", "Ab3dEf6hIj9kLm2nOp5qRs8tUv1wXy4zAB7c"].join("");
const leaking = `export const token = ${JSON.stringify(FAKE_TOKEN)};\n`;

async function fixture(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "metro-secrets-"));
  try {
    expect(Bun.spawnSync(["git", "init", root], { env: cleanGitEnv() }).exitCode).toBe(0);
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const git = (root: string, ...args: string[]) =>
  Bun.spawnSync(["git", "-C", root, ...args], { env: cleanGitEnv() });
const gitOk = (root: string, ...args: string[]) => expect(git(root, ...args).exitCode).toBe(0);
const secretScan = (args: string[], env: Record<string, string> = cleanGitEnv()) => {
  const result = Bun.spawnSync(["node", resolve("scripts/gates/secrets.ts"), ...args], { env });
  return {
    exitCode: result.exitCode,
    stderr: result.stderr.toString(),
    output: result.stdout.toString() + result.stderr.toString(),
  };
};
const expectLeak = (scan: { exitCode: number | null; output: string }) => {
  expect(scan.output).toContain("leaks found");
  expect(scan.exitCode).not.toBe(0);
};

async function track(root: string, path: string, content: string) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
  gitOk(root, "add", path);
}

/** Stages `path` with `content` and the given mode, without touching the working tree. */
async function stage(root: string, path: string, content: string, mode = "100644") {
  await writeFile(join(root, "scratch.txt"), content);
  const hash = git(root, "hash-object", "-w", "scratch.txt").stdout.toString().trim();
  gitOk(root, "update-index", "--add", "--cacheinfo", `${mode},${hash},${path}`);
}

/** Object id staged for `path` (stage 0). */
const indexedObject = (root: string, path: string) =>
  git(root, "ls-files", "-s", "--", path).stdout.toString().trim().split(/\s+/u)[1] ?? "";

test(
  "the scan finds a fake credential in the requested repository even when GIT_DIR points elsewhere",
  () =>
    fixture(async (root) => {
      const decoy = `${root}-decoy`;
      try {
        expect(Bun.spawnSync(["git", "init", decoy], { env: cleanGitEnv() }).exitCode).toBe(0);
        await track(root, "fixture.ts", leaking);
        expectLeak(secretScan([root], { ...cleanGitEnv(), GIT_DIR: join(decoy, ".git") }));
      } finally {
        await rm(decoy, { recursive: true, force: true });
      }
    }),
  30000,
);

test(
  "a symlink to a tracked regular file, relative to its directory, is accepted and its target still scanned",
  () =>
    fixture(async (root) => {
      await track(root, "AGENTS.md", "plain instructions\n");
      await stage(root, "CLAUDE.md", "AGENTS.md", "120000");
      await track(root, "docs/guide.md", "guide\n");
      await stage(root, "docs/alias.md", "guide.md", "120000");
      const clean = secretScan([root]);
      expect(clean.stderr).not.toContain("Tracked symlink");
      expect(clean.exitCode).toBe(0);
      await track(root, "AGENTS.md", leaking);
      expectLeak(secretScan([root]));
    }),
  30000,
);

test(
  "an unsafe symlink target or a submodule entry fails the scan",
  () =>
    fixture(async (root) => {
      await track(root, "AGENTS.md", "plain\n");
      await stage(root, "other-link", "AGENTS.md", "120000");
      // One target per way a link can be unsafe: empty, absolute or drive path, a trailing newline, a `.` or `..`
      // segment, a target that is not tracked, and a link to another link.
      const unsafe = [
        "",
        "/etc/passwd",
        "C:\\secret",
        "AGENTS.md\n",
        "../outside",
        "sub/../AGENTS.md",
      ];
      for (const target of [...unsafe, "./AGENTS.md", "missing.md", "other-link"]) {
        await stage(root, "bad-link", target, "120000");
        const scan = secretScan([root]);
        expect(scan.stderr, JSON.stringify(target)).toContain("Tracked symlink or submodule");
        expect(scan.stderr).toContain("bad-link");
        expect(scan.exitCode).not.toBe(0);
      }
      gitOk(root, "rm", "--cached", "-q", "bad-link");
      gitOk(
        root,
        "update-index",
        "--add",
        "--cacheinfo",
        "160000,0123456789abcdef0123456789abcdef01234567,vendor/sub",
      );
      expect(secretScan([root]).stderr).toContain("Tracked symlink or submodule");
    }),
  60000,
);

test(
  "METRO-28 a working-tree symlink replacing a tracked file is never followed",
  () =>
    fixture(async (root) => {
      const outside = `${root}-outside`;
      try {
        await track(root, "AGENTS.md", "plain instructions\n");
        await mkdir(outside, { recursive: true });
        await writeFile(join(outside, "stolen.txt"), leaking);
        await rm(join(root, "AGENTS.md"));
        try {
          await symlink(join(outside, "stolen.txt"), join(root, "AGENTS.md"));
        } catch (error) {
          // Never skip silently: this test is the proof for acceptance criterion 1.
          throw new Error(
            "Cannot create a symlink, so the METRO-28 symlink test cannot run. On Windows enable Developer Mode " +
              `or run with symlink privilege; on POSIX check file system support. Cause: ${String(error)}`,
            { cause: error },
          );
        }
        const status = git(root, "status", "--porcelain").stdout.toString();
        if (!status.includes("T AGENTS.md"))
          throw new Error(
            `Git does not see the symlink as a typechange (core.symlinks=false?): ${status}`,
          );
        // Following the link would copy the outside credential into the scan and fail the gate.
        const scan = secretScan([root]);
        expect(scan.output).toContain("no leaks found");
        expect(scan.exitCode).toBe(0);
      } finally {
        await rm(outside, { recursive: true, force: true });
      }
    }),
  30000,
);

test(
  "METRO-28 the scan reads the index: unstaged is outside it, staged is found after the file changes or goes, intent-to-add is empty",
  () =>
    fixture(async (root) => {
      await track(root, "fixture.ts", "export const token = 'clean';\n");
      await writeFile(join(root, "fixture.ts"), leaking);
      await writeFile(join(root, "draft.ts"), leaking);
      gitOk(root, "add", "--intent-to-add", "draft.ts");
      expect(secretScan([root]).exitCode).toBe(0);
      gitOk(root, "add", "fixture.ts");
      for (const change of [
        async () => {},
        () => writeFile(join(root, "fixture.ts"), "export const token = 'removed';\n"),
        () => rm(join(root, "fixture.ts")),
      ]) {
        await change();
        expectLeak(secretScan([root]));
      }
    }),
  120000,
);

test(
  "METRO-28 the scan reads the stored (LF) bytes, not the CRLF working-tree bytes",
  () =>
    fixture(async (root) => {
      gitOk(root, "config", "core.autocrlf", "true");
      await writeFile(join(root, "crlf.txt"), "first\r\nsecond\r\n");
      gitOk(root, "add", "crlf.txt");
      const object = indexedObject(root, "crlf.txt");
      const stored = readChunk(root, [object], objectSizes(root, [object])).get(object);
      expect(stored?.toString("utf8")).toBe("first\nsecond\n");
    }),
  30000,
);

test(
  "METRO-28 a replace ref cannot change the scanned bytes, case-only path twins are all scanned, and many chunks are",
  () =>
    fixture(async (root) => {
      await track(root, "fixture.ts", leaking);
      await writeFile(join(root, "clean.txt"), "clean\n");
      const clean = git(root, "hash-object", "-w", "clean.txt").stdout.toString().trim();
      gitOk(root, "replace", "--force", indexedObject(root, "fixture.ts"), clean);
      expectLeak(secretScan([root]));
      gitOk(root, "rm", "--cached", "-q", "fixture.ts");
      // Sorted order puts "A.txt" first; on a case-insensitive disk "a.txt" would overwrite it.
      await stage(root, "A.txt", leaking);
      await stage(root, "a.txt", "clean\n");
      expectLeak(secretScan([root]));
      expectLeak(secretScan([root], { ...cleanGitEnv(), METRO_SECRETS_CHUNK_BYTES: "1" }));
      const bad = secretScan([root], { ...cleanGitEnv(), METRO_SECRETS_CHUNK_BYTES: "0" });
      expect(bad.stderr).toContain("METRO_SECRETS_CHUNK_BYTES");
      expect(bad.exitCode).not.toBe(0);
    }),
  60000,
);

test(
  "METRO-28 an unmerged index entry fails visibly instead of scanning one stage",
  () =>
    fixture(async (root) => {
      await track(root, "AGENTS.md", "plain\n");
      const hash = indexedObject(root, "AGENTS.md");
      const info = Bun.spawnSync(["git", "-C", root, "update-index", "--index-info"], {
        env: cleanGitEnv(),
        stdin: new TextEncoder().encode(
          `0 ${"0".repeat(hash.length)}\tAGENTS.md\n100644 ${hash} 2\tAGENTS.md\n100644 ${hash} 3\tAGENTS.md\n`,
        ),
      });
      expect(info.exitCode).toBe(0);
      const scan = secretScan([root]);
      expect(scan.stderr).toContain("Unmerged");
      expect(scan.exitCode).not.toBe(0);
    }),
  30000,
);

test("FND-S6 history scan fails visibly on a shallow clone", async () => {
  const base = await mkdtemp(join(tmpdir(), "metro-history-"));
  try {
    const source = join(base, "source");
    await mkdir(source);
    expect(
      Bun.spawnSync(["git", "init", "-b", "main", source], { env: cleanGitEnv() }).exitCode,
    ).toBe(0);
    gitOk(source, "config", "user.email", "fixture@example.invalid");
    gitOk(source, "config", "user.name", "History fixture");
    gitOk(source, "config", "commit.gpgsign", "false");
    for (const name of ["one", "two"]) {
      await track(source, `${name}.txt`, `${name}\n`);
      gitOk(source, "commit", "-q", "-m", `chore: ${name}`);
    }
    const shallow = join(base, "shallow");
    gitOk(base, "clone", "-q", "--depth", "1", pathToFileURL(source).href, shallow);
    const scan = secretScan(["--history", shallow]);
    expect(scan.exitCode).not.toBe(0);
    expect(scan.stderr).toContain("full clone");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 60000);

test("METRO-28 planChunks bounds each chunk and isolates an oversized blob", () => {
  const sizes = new Map([
    ["a", 60],
    ["b", 60],
    ["c", 10],
    ["d", 500],
    ["e", 1],
  ]);
  expect(planChunks(sizes, 100)).toEqual([["a"], ["b", "c"], ["d"], ["e"]]);
  expect(planChunks(new Map(), 100)).toEqual([]);
});

test("METRO-28 staging names are index-numbered and git runs without replace objects", () => {
  expect(stagingPath("/s", 3, "A.txt")).not.toBe(stagingPath("/s", 4, "a.txt"));
  expect(stagingPath("/s", 3, "docs/a.md").replaceAll("\\", "/")).toBe("/s/3/docs/a.md");
  expect(gitArgs("/r", ["ls-files"])).toEqual(["--no-replace-objects", "-C", "/r", "ls-files"]);
});

test(
  "METRO-28 unreadable index objects fail visibly",
  () =>
    fixture(async (root) => {
      await track(root, "fixture.ts", "x\n");
      const object = indexedObject(root, "fixture.ts");
      expect(objectSizes(root, [])).toEqual(new Map());
      const tree = git(root, "write-tree").stdout.toString().trim();
      expect(() => objectSizes(root, [tree])).toThrow("not a readable blob");
      expect(() => objectSizes(root, ["0".repeat(object.length)])).toThrow("not a readable blob");
      expect(() => readChunk(root, [object], new Map([[object, 999]]))).toThrow(
        "Index object changed size",
      );
    }),
  30000,
);

test("METRO-92 cat-file output whose blob is not followed by a newline fails visibly", () => {
  const object = "a".repeat(40);
  const sizes = new Map([[object, 3]]);
  const serve =
    (tail: string): GitRunner =>
    () =>
      Buffer.from(`${object} blob 3\nabc${tail}`);
  expect(readChunk("/r", [object], sizes, serve("\n")).get(object)?.toString("utf8")).toBe("abc");
  for (const tail of ["", "Z"])
    expect(() => readChunk("/r", [object], sizes, serve(tail))).toThrow(
      `Truncated git cat-file output at ${object}`,
    );
});
