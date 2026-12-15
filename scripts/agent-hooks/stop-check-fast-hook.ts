// Entry for the Stop hook. No `import.meta.main` gate: a Node without it would skip main and exit 0.
import { readFileSync } from "node:fs";

import { stopMain } from "./stop-check-fast.ts";

try {
  process.exitCode = stopMain(readFileSync(0, "utf8"), process.versions.node);
} catch {
  // A crash reports without blocking (exit 1), so it cannot loop; the error text is not shown.
  console.error(
    "Stop hook crashed before check:fast finished; run bun run check:fast by hand (planning#266).",
  );
  process.exitCode = 1;
}
