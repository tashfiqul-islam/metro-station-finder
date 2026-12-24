// Entry for the PreToolUse hook. No `import.meta.main` gate: a Node without it would skip main and fail open.
import { readFileSync } from "node:fs";

import { guardMain } from "./bypass-guard.ts";

try {
  process.exitCode = guardMain(readFileSync(0, "utf8"), process.versions.node);
} catch {
  // A crash blocks the call too; the error text can carry input, so it is not shown.
  console.error("Bypass guard failed, so the call is blocked.");
  process.exitCode = 2;
}
