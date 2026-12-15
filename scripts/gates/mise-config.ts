import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

import { isRecord } from "../lib/guards";

/** An empty file in the ignored `.local/`, created or emptied when needed; mise reads it instead of the global config. */
export function emptyMiseConfig(cwd: string): string {
  const path = join(cwd, ".local", "mise-global-empty.toml");
  if (!existsSync(path) || statSync(path).size > 0) {
    mkdirSync(join(cwd, ".local"), { recursive: true });
    writeFileSync(path, "");
  }
  return path;
}

/** The one fixed fix for a mise config outside the repository that adds or forces tools (planning#223). */
export const MISE_GLOBAL_FIX =
  "Point MISE_GLOBAL_CONFIG_FILE at an empty file so mise ignores your personal config here: `bun run setup` does it with .local/mise-global-empty.toml; by hand, create that empty file and set MISE_GLOBAL_CONFIG_FILE to its absolute path before running mise or bun. That variable replaces only the global config: remove or rename any other listed file that remains.";

/**
 * Added when a listed file is a parent-folder config (planning#232). mise searches every folder above the checkout
 * and stops below a `ceiling_paths` folder, which it does not search itself (https://mise.jdx.dev/configuration/settings.html#ceiling_paths),
 * so for a checkout under the home folder it loads ~/.config/mise/config.toml as a parent-folder config even when
 * MISE_GLOBAL_CONFIG_FILE points elsewhere.
 */
export const MISE_CEILING_FIX =
  "A listed file is a parent-folder config: mise loads it because it sits in a folder above this checkout. Set MISE_CEILING_PATHS to the checkout's parent folder so mise stops searching there: `bun run setup` does it; by hand, set it to that absolute path before running mise or bun.";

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

/** Runs `mise config ls --json` in the repository; returns the fixed problem text, or undefined when clean. */
export function miseConfigProblem(
  root: string,
  env: Readonly<Record<string, string | undefined>>,
): string | undefined {
  // The spawn error and stderr are not printed: they can carry local paths beyond the config files.
  const failed =
    "`mise config ls --json` failed. Is mise installed and on PATH? Run the documented mise setup.";
  const foreign = listForeign(root, env);
  if (foreign === undefined) return failed;
  if (foreign.length === 0) return undefined;
  // Detection is unchanged. Up to two more listings with an empty global config decide only whether the ceiling fix
  // applies: an entry that survives the empty global config but not the ceiling comes from a parent-folder config,
  // even when that file is also the global config (~/.config/mise/config.toml for a checkout under home).
  // Each mise start costs 0.1 to 0.2 s on a loaded Windows machine (planning#253), so a listing whose answer is
  // already known is skipped: setup already passes the emptied global config, and an empty listing has nothing for
  // the ceiling to remove.
  const parent = resolve(root, "..");
  let parentFolder = false;
  if (parent !== resolve(root)) {
    const empty = emptyMiseConfig(root);
    const noGlobal = { ...env, MISE_GLOBAL_CONFIG_FILE: empty };
    const uncapped =
      env["MISE_GLOBAL_CONFIG_FILE"] === empty ? foreign : listForeign(root, noGlobal);
    if (uncapped === undefined) return failed;
    if (uncapped.length > 0) {
      const ceiled = listForeign(root, { ...noGlobal, MISE_CEILING_PATHS: parent });
      if (ceiled === undefined) return failed;
      parentFolder = uncapped.some((entry) => !ceiled.includes(entry));
    }
  }
  return `A mise config outside this repository adds or overrides tools that mise.lock does not cover, so \`mise install --locked\` fails: ${foreign.join(", ")}. ${MISE_GLOBAL_FIX}${parentFolder ? ` ${MISE_CEILING_FIX}` : ""}`;
}
