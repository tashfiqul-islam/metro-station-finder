import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";

/** The exact Node version in package.json `engines.node` (also mise.toml's pin). */
export function pinnedNode(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  const engines = isRecord(manifest) ? manifest["engines"] : undefined;
  const node = isRecord(engines) ? engines["node"] : undefined;
  if (typeof node !== "string") throw new Error("package.json engines.node is missing");
  return node;
}

/**
 * A fixed message when the running Node is not the pinned one, else undefined. The hooks run through
 * `mise exec`, so a mismatch means mise or its config is wrong; another Node could mis-run the hook.
 */
export function nodePinProblem(actual: string, pinned: string): string | undefined {
  return actual === pinned
    ? undefined
    : `Agent hook needs Node ${pinned} (package.json engines) but got ${actual}. Run the documented mise setup.`;
}
