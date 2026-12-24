import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { cleanGitEnv } from "./git-env.ts";

/** The files of the repository at `root` that git tracks or would track, without those deleted from the working tree. */
export function gitFiles(root: string): string[] {
  return execFileSync(
    "git",
    ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    { encoding: "utf8", env: cleanGitEnv() },
  )
    .split("\0")
    .filter((file) => file !== "" && existsSync(join(root, file)));
}
