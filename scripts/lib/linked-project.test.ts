import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createLinkedProject, removeLinkedProject, removeLinkedTree } from "./linked-project";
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

test("planning#231 a tree with nested links is removed without touching any target", () =>
  withTarget(async (first) =>
    withTarget(async (second) => {
      const root = await mkdtemp(join(tmpdir(), "metro-linked-tree-"));
      await mkdir(join(root, "apps", "web"), { recursive: true });
      await symlink(first, join(root, "node_modules"), "junction");
      await symlink(second, join(root, "apps", "web", "node_modules"), "junction");
      await removeLinkedTree(root, {
        node_modules: first,
        "apps/web/node_modules": second,
      });
      expect(existsSync(root)).toBe(false);
      expect(await readFile(join(first, "pkg", "keep.txt"), "utf8")).toBe("keep");
      expect(await readFile(join(second, "pkg", "keep.txt"), "utf8")).toBe("keep");
    }),
  ));

test("planning#231 a tree removal fails visibly when any target is gone", () =>
  withTarget(async (first) =>
    withTarget(async (second) => {
      const root = await mkdtemp(join(tmpdir(), "metro-linked-tree-"));
      await mkdir(join(root, "apps"), { recursive: true });
      await symlink(first, join(root, "node_modules"), "junction");
      await symlink(second, join(root, "apps", "node_modules"), "junction");
      await rm(second, { recursive: true });
      await expectRejection(
        removeLinkedTree(root, { node_modules: first, "apps/node_modules": second }),
        "removed the linked",
      );
      expect(existsSync(root)).toBe(false);
      expect(existsSync(first)).toBe(true);
    }),
  ));

test("planning#228 removal fails visibly when the target is gone", () =>
  withTarget(async (target) => {
    const root = await createLinkedProject("metro-linked-", target);
    await rm(target, { recursive: true });
    await expectRejection(removeLinkedProject(root, target), "removed the linked");
    expect(existsSync(root)).toBe(false);
  }));
