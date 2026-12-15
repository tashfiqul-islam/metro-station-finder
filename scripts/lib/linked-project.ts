import { existsSync } from "node:fs";
import { mkdtemp, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * Throwaway projects for tools that resolve packages (tsc, Vitest). They live in the OS temp directory, not
 * under `.local`: editors scan the workspace and hold handles on new folders, so removing them fails with
 * EBUSY on Windows (planning#228). A `node_modules` junction (a directory symlink on POSIX) to `target`
 * lets packages resolve as they do in the repository.
 */
export async function createLinkedProject(
  prefix: string,
  target = resolve("node_modules"),
): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  try {
    await symlink(target, join(root, "node_modules"), "junction");
  } catch (error) {
    await rm(root, { recursive: true });
    throw error;
  }
  return root;
}

/**
 * Unlinks the junction before the recursive removal, so the removal can never reach `target`, then fails
 * visibly if `target` is gone anyway.
 */
export async function removeLinkedProject(
  root: string,
  target = resolve("node_modules"),
): Promise<void> {
  await removeLinkedTree(root, { node_modules: target });
}

/**
 * The same for a tree with several links: `links` maps each link path, relative to `root`, to its target.
 * Every link is unlinked before the recursive removal, and every target must still exist afterwards.
 */
export async function removeLinkedTree(
  root: string,
  links: Readonly<Record<string, string>>,
): Promise<void> {
  for (const link of Object.keys(links)) {
    const path = join(root, link);
    if (existsSync(path)) await unlink(path);
  }
  await rm(root, { recursive: true });
  for (const target of Object.values(links)) {
    if (!existsSync(target)) throw new Error(`Removing ${root} removed the linked ${target}`);
  }
}
