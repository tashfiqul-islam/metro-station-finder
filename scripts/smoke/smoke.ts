import { fileURLToPath } from "node:url";

import { smokeMain } from "./smoke-port.ts";

/**
 * `bun run smoke` (METRO-130): runs Playwright; the preview server binds its own free port (planning#278), so parallel
 * worktrees never wait on one fixed port. SMOKE_PORT fixes the port. Extra arguments go to `playwright test`.
 */
const cli = fileURLToPath(new URL("../../node_modules/@playwright/test/cli.js", import.meta.url));
process.exitCode = await smokeMain(process.argv.slice(2), process.env, cli);
