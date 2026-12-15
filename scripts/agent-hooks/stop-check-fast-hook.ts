// Entry for the Stop hook. No `import.meta.main` gate: a Node without it would skip main and exit 0.
import { readFileSync } from "node:fs";

import { stopMain } from "./stop-check-fast.ts";

process.exitCode = stopMain(readFileSync(0, "utf8"), process.versions.node);
