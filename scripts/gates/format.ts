import { spawnSync } from "node:child_process";

import { gitFiles } from "../lib/git-files.ts";

const files = gitFiles(".").filter((file) =>
  /\.(ts|tsx|js|mjs|css|html|md|json|jsonc|toml|yaml|yml)$/u.test(file),
);
if (files.length === 0) throw new Error("No supported source/configuration files found");
const mode = process.argv[2];
if (mode !== "--check" && mode !== "--write") throw new Error("Expected --check or --write");
const result = spawnSync("bun", ["run", "oxfmt", mode, ...files], {
  stdio: "inherit",
  shell: false,
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
