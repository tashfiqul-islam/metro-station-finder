// Entry for the PreToolUse hook. No `import.meta.main` gate: a Node without it would skip main and fail open.
import { readFileSync } from "node:fs";

import { guardMain } from "./bypass-guard.ts";

process.exitCode = guardMain(readFileSync(0, "utf8"), process.versions.node);
