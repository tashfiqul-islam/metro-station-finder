import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { isRecord } from "../lib/guards";
import { validateConfiguration, validateRuntimes } from "./configuration";
import { hookWarning } from "./hooks-status";
import { miseConfigProblem } from "./mise-config";

const root = fileURLToPath(new URL("../..", import.meta.url));
// Only `bootstrap` passes --mise-config: a personal mise config breaks `mise install --locked` and nothing else.
const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--mise-config"))
  throw new Error(
    `Unknown tools.ts argument. Expected none or --mise-config, got: ${args.join(" ")}`,
  );
// First, so a personal mise config gets the fix instead of a wrong-version error.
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
// Visible but not blocking.
const warning = hookWarning(process.cwd());
if (warning !== undefined) console.warn(`WARNING: ${warning}`);
