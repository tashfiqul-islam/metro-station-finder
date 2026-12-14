import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLinkedProject, removeLinkedProject } from "./linked-project";
import { expectRejection } from "./test-support";

// Every case links to a throwaway target, never to the repository's node_modules.
async function withTarget(run: (target: string) => Promise<void>) {
  const target = await mkdtemp(join(tmpdir(), "metro-link-target-"));
  try {
    await mkdir(join(target, "pkg"));
    await writeFile(join(target, "pkg", "keep.txt"), "keep");
    await run(target);
  } finally {
    await rm(target, { recursive: true, force: true });
  }
}

test("planning#228 a linked project resolves through the junction and removal keeps the target", () =>
  withTarget(async (target) => {
    const root = await createLinkedProject("metro-linked-", target);
    expect(await readFile(join(root, "node_modules", "pkg", "keep.txt"), "utf8")).toBe("keep");
    await removeLinkedProject(root, target);
    expect(existsSync(root)).toBe(false);
    expect(await readFile(join(target, "pkg", "keep.txt"), "utf8")).toBe("keep");
  }));

test("planning#228 a failed link removes the new folder and rethrows", async () => {
  const prefix = `metro-linked-fail-${process.pid}-`;
  // A NUL byte makes symlink reject after the folder exists, on every platform.
  await expectRejection(createLinkedProject(prefix, "bad\0target"));
  expect((await readdir(tmpdir())).filter((name) => name.startsWith(prefix))).toEqual([]);
});

test("planning#228 removal fails visibly when the target is gone", () =>
  withTarget(async (target) => {
    const root = await createLinkedProject("metro-linked-", target);
    await rm(target, { recursive: true });
    await expectRejection(removeLinkedProject(root, target), "removed the linked");
    expect(existsSync(root)).toBe(false);
  }));
