import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";

import { checkLinks, formatProblem } from "../gates/links";
import { cleanGitEnv } from "../lib/git-env";
import { isRecord } from "../lib/guards";

const root = resolve(import.meta.dir, "..", "..");
const read = (file: string) => readFile(join(root, file), "utf8");
/** Raw git output: callers decide what to trim, so a stray trailing newline stays visible. */
const git = (...args: string[]) =>
  Bun.spawnSync(["git", ...args], { cwd: root, env: cleanGitEnv() }).stdout.toString();

const MIT = `MIT License

Copyright (c) 2026 Tashfiqul Islam

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;

test("FND-H4 LICENSE holds the exact MIT text and the manifest declares MIT", async () => {
  expect((await read("LICENSE")).replaceAll("\r\n", "\n")).toBe(MIT);
  const manifest: unknown = JSON.parse(await read("package.json"));
  expect(isRecord(manifest) ? manifest["license"] : undefined).toBe("MIT");
});

test("FND-H5 CLAUDE.md is a git symlink to AGENTS.md", () => {
  // Read from git objects, not the working tree: a checkout without symlink support turns the link
  // into a text file, and the committed content is what every other checkout gets.
  const [entry = ""] = git("ls-files", "-s", "--", "CLAUDE.md").trim().split("\t");
  const [mode = "", object = ""] = entry.split(" ");
  expect(mode).toBe("120000");
  expect(git("cat-file", "blob", object)).toBe("AGENTS.md");
});

test("FND-H1 the real repository Markdown has no broken relative link or anchor", async () => {
  const files = [
    "README.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "docs/development.md",
    "docs/adr/0000-template.md",
    "docs/adr/0001-foundation-baseline.md",
    ...(await readdir(join(root, "docs/agents")))
      .filter((file) => file.endsWith(".md"))
      .map((file) => `docs/agents/${file}`),
  ];
  const problems = await checkLinks(root, files);
  expect(problems.map(formatProblem)).toEqual([]);
});
