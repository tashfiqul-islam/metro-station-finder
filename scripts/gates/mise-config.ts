import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { isRecord } from "../lib/guards";

/** An empty file in the ignored `.local/`, which mise reads instead of the global config. */
export function emptyMiseConfig(cwd: string): string {
  const path = join(cwd, ".local", "mise-global-empty.toml");
  if (!existsSync(path) || statSync(path).size > 0) {
    mkdirSync(join(cwd, ".local"), { recursive: true });
    writeFileSync(path, "");
  }
  return path;
}

/** The fix for a mise config outside the repository that adds or forces tools. */
export const MISE_GLOBAL_FIX =
  "Point MISE_GLOBAL_CONFIG_FILE at an empty file so mise ignores your personal config here: `bun run setup` does it with .local/mise-global-empty.toml; by hand, create that empty file and set MISE_GLOBAL_CONFIG_FILE to its absolute path before running mise or bun. That variable replaces only the global config: remove or rename any other listed file that remains.";

/**
 * Added when a listed file is a parent-folder config. mise searches every folder above the checkout, so under the home
 * folder it loads ~/.config/mise/config.toml even when MISE_GLOBAL_CONFIG_FILE points elsewhere.
 */
export const MISE_CEILING_FIX =
  "A listed file is a parent-folder config: mise loads it because it sits in a folder above this checkout. Set MISE_CEILING_PATHS to the checkout's parent folder so mise stops searching there: `bun run setup` does it; by hand, set it to that absolute path before running mise or bun.";

/** One loaded config file as `mise config ls --json` reports it. */
interface MiseConfigFile {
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
 * Tools that a config outside the repository adds, as `tool (file)`. Locked mode fails on any tool the lockfile lacks. A
 * repository pin repeated outside is harmless, unless that file is an override file, which beats project config.
 */
export function foreignMiseTools(root: string, configs: readonly MiseConfigFile[]): string[] {
  const own = new Set(configs.filter((c) => inside(root, c.path)).flatMap((c) => c.tools));
  return configs
    .filter((c) => !inside(root, c.path))
    .flatMap((c) =>
      c.tools.filter((tool) => c.override || !own.has(tool)).map((tool) => `${tool} (${c.path})`),
    );
}

/** `foreignMiseTools` from `mise config ls --json` run in the repository, or undefined when mise fails. */
function listForeign(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): string[] | undefined {
  const result = spawnSync("mise", ["config", "ls", "--json"], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  if (result.error !== undefined || result.status !== 0) return undefined;
  return foreignMiseTools(root, parseMiseConfigs(JSON.parse(result.stdout)));
}

/**
 * Runs `mise config ls --json` in the repository; returns the fixed problem text, or undefined when clean. `list` is a
 * parameter so the choice of fix can be proven without starting mise.
 */
export function miseConfigProblem(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
  list: typeof listForeign = listForeign,
): string | undefined {
  // The spawn error and stderr are not printed: they can carry local paths beyond the config files.
  const failed =
    "`mise config ls --json` failed. Is mise installed and on PATH? Run the documented mise setup.";
  const foreign = list(root, env);
  if (foreign === undefined) return failed;
  if (foreign.length === 0) return undefined;
  // Whether the ceiling fix applies: an entry that survives an empty global config but not the ceiling comes from a
  // parent-folder config. mise starts slowly on Windows, so a listing whose answer is known is skipped.
  const parent = resolve(root, "..");
  let parentFolder = false;
  if (parent !== resolve(root)) {
    const empty = emptyMiseConfig(root);
    const noGlobal = { ...env, MISE_GLOBAL_CONFIG_FILE: empty };
    const uncapped = env["MISE_GLOBAL_CONFIG_FILE"] === empty ? foreign : list(root, noGlobal);
    if (uncapped === undefined) return failed;
    if (uncapped.length > 0) {
      const ceiled = list(root, { ...noGlobal, MISE_CEILING_PATHS: parent });
      if (ceiled === undefined) return failed;
      parentFolder = uncapped.some((entry) => !ceiled.includes(entry));
    }
  }
  return `A mise config outside this repository adds or overrides tools that mise.lock does not cover, so \`mise install --locked\` fails: ${foreign.join(", ")}. ${MISE_GLOBAL_FIX}${parentFolder ? ` ${MISE_CEILING_FIX}` : ""}`;
}
