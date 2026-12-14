import { spawnSync } from "node:child_process";
import { isAbsolute, relative } from "node:path";

import { isRecord } from "../lib/guards";

/** The one fixed fix for a mise config outside the repository that adds or forces tools (planning#223). */
export const MISE_GLOBAL_FIX =
  "Point MISE_GLOBAL_CONFIG_FILE at an empty file so mise ignores your personal config here: `bun run setup` does it with .local/mise-global-empty.toml; by hand, create that empty file and set MISE_GLOBAL_CONFIG_FILE to its absolute path before running mise or bun. That variable replaces only the global config: remove or rename any other listed file, such as a parent directory's mise.toml or ~/.config/mise/config.toml for a checkout under your home directory.";

/** One loaded config file as `mise config ls --json` reports it. */
export interface MiseConfigFile {
  readonly path: string;
  readonly tools: readonly string[];
  readonly override: boolean;
}

/** Shapes `mise config ls --json` output; anything unexpected throws, so a format change fails visibly. */
export function parseMiseConfigs(json: unknown): MiseConfigFile[] {
  if (!Array.isArray(json)) throw new Error("mise config ls --json did not return an array");
  return json.map((entry: unknown) => {
    const tools = isRecord(entry) ? entry["tools"] : undefined;
    if (
      !isRecord(entry) ||
      typeof entry["path"] !== "string" ||
      !Array.isArray(tools) ||
      !tools.every((tool) => typeof tool === "string") ||
      typeof entry["override"] !== "boolean"
    )
      throw new Error("mise config ls --json returned an entry without path, tools and override");
    return { path: entry["path"], tools, override: entry["override"] };
  });
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Tools that a loaded config outside the repository brings into it, as `tool (file)`. Locked mode errors on any
 * tool the lockfile does not record, even when installed, so a personal `go = "latest"` fails
 * `mise install --locked` here. A repository pin repeated outside (a parent checkout, or a global pin the
 * project shadows) is harmless, unless that file is an override file, which beats project config.
 */
export function foreignMiseTools(root: string, configs: readonly MiseConfigFile[]): string[] {
  const own = new Set(configs.filter((c) => inside(root, c.path)).flatMap((c) => c.tools));
  return configs
    .filter((c) => !inside(root, c.path))
    .flatMap((c) =>
      c.tools.filter((tool) => c.override || !own.has(tool)).map((tool) => `${tool} (${c.path})`),
    );
}

/** Runs `mise config ls --json` in the repository; returns the fixed problem text, or undefined when clean. */
export function miseConfigProblem(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  const result = spawnSync("mise", ["config", "ls", "--json"], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  // The spawn error and stderr are not printed: they can carry local paths beyond the config files.
  if (result.error !== undefined || result.status !== 0)
    return "`mise config ls --json` failed. Is mise installed and on PATH? Run the documented mise setup.";
  const foreign = foreignMiseTools(root, parseMiseConfigs(JSON.parse(result.stdout)));
  if (foreign.length === 0) return undefined;
  return `A mise config outside this repository adds or overrides tools that mise.lock does not cover, so \`mise install --locked\` fails: ${foreign.join(", ")}. ${MISE_GLOBAL_FIX}`;
}
