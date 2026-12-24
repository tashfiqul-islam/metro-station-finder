import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { cleanGitEnv } from "../lib/git-env.ts";
import { checkLinks, githubSlugs, linkCheckMain } from "./links";

const roots: string[] = [];

async function fixture(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "metro-links-"));
  roots.push(root);
  for (const [name, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), body);
  }
  return root;
}

afterEach(async () => {
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

test("the process entry checks the repository given as its first argument", async () => {
  const root = await fixture({ "a.md": "[gone](missing.md)\n", "removed.md": "[x](missing.md)\n" });
  const git = (...args: string[]) =>
    Bun.spawnSync(["git", "-C", root, ...args], { env: cleanGitEnv() }).exitCode;
  expect(git("init", "-q")).toBe(0);
  // A file Git tracks but the working tree no longer has is skipped, not reported as unreadable.
  expect(git("add", "removed.md")).toBe(0);
  await rm(join(root, "removed.md"));
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await linkCheckMain([root]);
    expect(process.exitCode).toBe(1);
    expect(error.mock.calls).toEqual([["a.md:1 missing link target: missing.md"]]);
    process.exitCode = 0;
    await writeFile(join(root, "missing.md"), "# Found\n");
    await linkCheckMain([root]);
    expect(process.exitCode).toBe(0);
    expect(log.mock.calls).toEqual([["Links ok: 2 Markdown files"]]);
  } finally {
    error.mockRestore();
    log.mockRestore();
    process.exitCode = previous ?? 0;
  }
});

test("resolving links pass: files, directories, anchors (duplicates suffixed), source lines, encoded, titled, root-absolute, parentheses; external and code are ignored", async () => {
  const root = await fixture({
    "README.md": [
      "# Title",
      "# Title",
      "[doc](docs/a.md) [anchor](docs/a.md#second-part) [dir](docs/) [self](#title) [dup](#title-1) [line](src.ts#L10)",
      '[a](docs/my%20file.md "title") [r](/docs/my%20file.md#mine) [p](a%20(1).md)',
      "[web](https://example.invalid/x) [mail](mailto:a@example.invalid) <https://example.invalid>",
      "```md",
      "[fenced](missing.md)",
      "```",
      "`[inline](missing.md)`",
    ].join("\n"),
    "docs/a.md": "# A\n\n## Second part\n",
    "docs/my file.md": "# Mine\n",
    "a (1).md": "# A\n",
    "src.ts": "export {};\n",
  });
  expect(await checkLinks(root, ["README.md", "docs/a.md"])).toEqual([]);
});

test("a missing target, anchor, reference definition or image, an escape, a malformed escape and an unbalanced name fail with file:line", async () => {
  const root = await fixture({
    "docs/b.md": [
      "# B",
      "[gone](missing.md)",
      "[a](a.md#nope) [b](#absent)",
      "[ref][r] ![img](img/none.png)",
      "[up](../../outside.md) [bad](%E0%A4%A.md) [p](gone(1).md)",
      "[r]: none.md",
    ].join("\n"),
    "docs/a.md": "# A\n",
  });
  const expected: [number, string][] = [
    [2, "missing link target: missing.md"],
    [3, "missing heading anchor: a.md#nope"],
    [3, "missing heading anchor: #absent"],
    [4, "missing link target: img/none.png"],
    [5, "link escapes the repository: ../../outside.md"],
    [5, "missing link target: %E0%A4%A.md"],
    [5, "missing link target: gone(1).md"],
    [6, "missing link target: none.md"],
  ];
  expect(await checkLinks(root, ["docs/b.md", "docs/a.md"])).toEqual(
    expected.map(([line, message]) => ({ file: "docs/b.md", line, message })),
  );
});

test("GitHub slugs: lowercase, punctuation and HTML tags stripped, spaces to hyphens, duplicates suffixed, code fences ignored", () => {
  expect(
    githubSlugs(
      "# Hello, World!\n## `code` and *Emphasis*\n## Hello, World!\n## [Link](x.md) text\n```\n# not a heading\n```\n",
    ),
  ).toEqual(["hello-world", "code-and-emphasis", "hello-world-1", "link-text"]);
  // A nested tag must not leave a new tag behind.
  expect(githubSlugs("# Press <kbd>Ctrl</kbd> and <<b>kbd> twice\n")).toEqual([
    "press-ctrl-and-kbd-twice",
  ]);
});
