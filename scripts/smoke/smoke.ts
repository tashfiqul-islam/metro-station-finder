import { fileURLToPath } from "node:url";

import { smokeMain } from "./smoke-port.ts";

/**
 * `bun run smoke`: runs Playwright with the given arguments. The preview server binds a free port, so parallel worktrees
 * do not collide; SMOKE_PORT fixes the port.
 */
const cli = fileURLToPath(new URL("../../node_modules/@playwright/test/cli.js", import.meta.url));
process.exitCode = await smokeMain(process.argv.slice(2), process.env, cli);
