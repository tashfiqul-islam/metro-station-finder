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
  const link = join(root, "node_modules");
  if (existsSync(link)) await unlink(link);
  await rm(root, { recursive: true });
  if (!existsSync(target)) throw new Error(`Removing ${root} removed the linked ${target}`);
}
