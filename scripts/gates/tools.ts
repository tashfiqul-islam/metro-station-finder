import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { isRecord } from "../lib/guards";
import { checkAgentEntry } from "./agent-entry";
import { validateConfiguration, validateRuntimes } from "./configuration";
import { hookWarning } from "./hooks-status";
import { miseConfigProblem } from "./mise-config";

const root = fileURLToPath(new URL("../..", import.meta.url));
// First, so a broken CLAUDE.md import gets the fix instead of an unexplained later failure (planning#218).
const entryProblem = checkAgentEntry(root);
if (entryProblem !== undefined) throw new Error(entryProblem);
// Only `bootstrap` passes --mise-config: it follows `mise install --locked`, the one command a personal mise config
// breaks; dev, build, smoke and check:fast must not fail on it (planning#239).
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--mise-config"))
  throw new Error(
    `Unknown tools.ts argument. Expected none or --mise-config, got: ${args.join(" ")}`,
  );
// Before the runtime checks, so a personal mise config gets the fix instead of a wrong-version error (planning#223).
if (args.includes("--mise-config")) {
  const miseProblem = miseConfigProblem(root, process.env);
  if (miseProblem !== undefined) throw new Error(miseProblem);
}
await validateConfiguration(root);

const manifest: unknown = JSON.parse(
  await readFile(new URL("../../package.json", import.meta.url), "utf8"),
);
const engines = isRecord(manifest) ? manifest["engines"] : undefined;
const wantBun = isRecord(engines) ? engines["bun"] : undefined;
const wantNode = isRecord(engines) ? engines["node"] : undefined;
if (typeof wantBun !== "string" || typeof wantNode !== "string")
  throw new Error("package.json engines must declare bun and node");
const node = Bun.spawnSync(["node", "--version"]);
if (node.exitCode !== 0) throw new Error("Node is required. Run the documented mise setup.");
const actualNode = node.stdout.toString().trim().replace(/^v/u, "");
validateRuntimes({ bun: wantBun, node: wantNode }, { bun: Bun.version, node: actualNode });
console.log(`Tools: Bun ${Bun.version}; Node ${actualNode}`);
// Visible, non-blocking (silent under CI=true): the checkout being bootstrapped is the working directory.
const warning = hookWarning(process.cwd());
if (warning !== undefined) console.warn(`WARNING: ${warning}`);
