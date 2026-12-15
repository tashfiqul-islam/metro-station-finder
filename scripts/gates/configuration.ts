import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { isRecord } from "../lib/guards.ts";
import { validateMiseLock } from "./mise-lock.ts";
import { exactToolVersion } from "./tool-pins.ts";

function record(value: unknown, name: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${name}: expected an object`);
  return value;
}

export async function validateConfiguration(root: string): Promise<void> {
  async function parse(file: string, toml = false) {
    try {
      const source = await readFile(join(root, file), "utf8");
      return record(toml ? Bun.TOML.parse(source) : JSON.parse(source), file);
    } catch (error) {
      throw new Error(`${file}: ${String(error)}`, { cause: error });
    }
  }
  const manifest = await parse("package.json");
  const engines = record(manifest["engines"], "package.json engines");
  const mise = await parse("mise.toml", true);
  const tools = record(mise["tools"], "mise.toml tools");
  for (const runtime of ["bun", "node"]) {
    const version = engines[runtime];
    if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/u.test(version))
      throw new Error(`package.json engines.${runtime}: exact stable version required`);
    if (tools[runtime] !== version)
      throw new Error(
        `mise.toml tools.${runtime} must match package.json engines.${runtime} (${version})`,
      );
  }
  for (const tool of ["gitleaks", "actionlint", "shellcheck", "zizmor"])
    exactToolVersion(tools, tool);
  await validateMiseLock(root, mise, tools);
  for (const [name, task] of Object.entries(record(mise["tasks"], "mise.toml tasks"))) {
    const description = record(task, `mise.toml tasks.${name}`)["description"];
    if (typeof description !== "string" || description.trim() === "")
      throw new Error(`mise.toml tasks.${name}.description is required`);
  }
  if (manifest["packageManager"] !== `bun@${String(engines["bun"])}`)
    throw new Error("package.json packageManager must match engines.bun");
  const trusted = manifest["trustedDependencies"];
  if (
    !Array.isArray(trusted) ||
    trusted.some((entry) => typeof entry !== "string") ||
    JSON.stringify(trusted) !== JSON.stringify(REVIEWED_TRUSTED_DEPENDENCIES)
  )
    throw new Error(
      `package.json trustedDependencies must equal the reviewed list ${JSON.stringify(REVIEWED_TRUSTED_DEPENDENCIES)}`,
    );
  const bunfig = await parse("bunfig.toml", true);
  const install = record(bunfig["install"], "bunfig.toml install");
  for (const [key, value] of Object.entries({
    exact: true,
    auto: "disable",
    linker: "isolated",
    saveTextLockfile: true,
  })) {
    if (install[key] !== value)
      throw new Error(`bunfig.toml install.${key} must be ${String(value)}`);
  }
  if (install["minimumReleaseAge"] !== RELEASE_COOLDOWN_SECONDS)
    throw new Error(`bunfig.toml install.minimumReleaseAge must be ${RELEASE_COOLDOWN_SECONDS}`);
  // METRO-35: tests run in a random order; the seed is chosen per run and printed by Bun, so a fixed seed
  // here would defeat the randomization. Reproduce a failure with `bun test --seed <printed seed>`.
  const testTable = record(bunfig["test"], "bunfig.toml test");
  if (testTable["randomize"] !== true) throw new Error("bunfig.toml test.randomize must be true");
  if (testTable["seed"] !== undefined)
    throw new Error("bunfig.toml test.seed must not be set (a fixed seed defeats randomization)");
  await validateVitestConfigs(root);
  const renovate = await readRenovate(root);
  const renovateAge = renovate["minimumReleaseAge"];
  if (typeof renovateAge !== "string")
    throw new Error(`${RENOVATE_FILE}: minimumReleaseAge is required`);
  if (durationSeconds(renovateAge) !== install["minimumReleaseAge"])
    throw new Error(
      `${RENOVATE_FILE}: minimumReleaseAge "${renovateAge}" must equal bunfig.toml install.minimumReleaseAge (${RELEASE_COOLDOWN_SECONDS} seconds)`,
    );
}

const VITEST_ROOT_CONFIG = "vitest.config.ts";
const VITEST_SHARED_OPTIONS = "vitest.shared.ts";
const VITEST_CONFIG_NAMES = ["vitest.config.ts", "vitest.config.mts", "vitest.config.js"];

/** Removes block comments and `//` comments (whole-line or trailing); a `//` inside a URL has no space before it. */
function stripComments(source: string): string {
  return source.replaceAll(/(^|\s)\/\*[\s\S]*?\*\//gu, "$1").replaceAll(/(^|\s)\/\/.*$/gmu, "$1");
}

async function exists(path: string): Promise<boolean> {
  return readFile(path, "utf8").then(
    () => true,
    () => false,
  );
}

/** Project Vitest config files under apps/*, packages/* and scripts, as repository-relative POSIX paths. */
async function projectVitestConfigs(root: string): Promise<string[]> {
  const directories = ["scripts"];
  for (const group of ["apps", "packages"]) {
    const entries = await readdir(join(root, group), { withFileTypes: true }).catch(() => []);
    for (const entry of entries)
      if (entry.isDirectory()) directories.push(`${group}/${entry.name}`);
  }
  const found: string[] = [];
  for (const directory of directories)
    for (const name of VITEST_CONFIG_NAMES) {
      const path = `${directory}/${name}`;
      if (await exists(join(root, path))) found.push(path);
    }
  return found;
}

/**
 * ADR-0016: Vitest runs beside Bun, so its order is held to the same rule as bunfig.toml (METRO-35).
 * A Vitest project does not inherit the root `test.sequence` (measured in workerd: with `shuffle` only in
 * the root config the tests inside a project's files kept their source order), so the rule lives in
 * vitest.shared.ts. That file must turn `sequence.shuffle` on, every Vitest config must spread
 * `sharedTestOptions`, and no config may set a fixed `seed` or switch shuffle off. The configs are
 * TypeScript, so this reads the text with comments removed.
 */
async function validateVitestConfigs(root: string): Promise<void> {
  const read = async (file: string): Promise<string> =>
    stripComments(
      await readFile(join(root, file), "utf8").catch((error: unknown) => {
        throw new Error(`${file}: ${String(error)}`, { cause: error });
      }),
    );
  if (!/\bshuffle\s*:\s*true\b/u.test(await read(VITEST_SHARED_OPTIONS)))
    throw new Error(`${VITEST_SHARED_OPTIONS}: test.sequence.shuffle must be true`);
  const configs = [VITEST_ROOT_CONFIG, ...(await projectVitestConfigs(root))];
  for (const file of [VITEST_SHARED_OPTIONS, ...configs]) {
    const source = await read(file);
    if (/\bseed\s*:/u.test(source))
      throw new Error(
        `${file}: test.sequence.seed must not be set (a fixed seed defeats randomization)`,
      );
    if (/\bshuffle\s*:\s*false\b/u.test(source))
      throw new Error(`${file}: test.sequence.shuffle must not be false`);
    if (file === VITEST_SHARED_OPTIONS) continue;
    // Inline projects (METRO-176) are checked one by one below, so the root's own spread is looked for outside them.
    const { outside, projects, unsupported } = splitInlineProjects(source);
    // Fail closed: a call, identifier or spread could hide a project that does not spread the options.
    if (unsupported.length > 0)
      throw new Error(
        `${file}: projects entry must be a directory string or an inline object, found ${unsupported[0]}`,
      );
    if (!SPREAD.test(outside))
      throw new Error(
        `${file}: must spread sharedTestOptions from ${VITEST_SHARED_OPTIONS} (a project does not inherit the root sequence)`,
      );
    for (const [index, project] of projects.entries())
      if (!SPREAD.test(project))
        throw new Error(
          `${file}: project ${/\bname\s*:\s*"([^"]+)"/u.exec(project)?.[1] ?? `#${index + 1}`} must spread sharedTestOptions from ${VITEST_SHARED_OPTIONS} (a project does not inherit the root sequence)`,
        );
  }
}

const SPREAD = /\.\.\.\s*sharedTestOptions\b/u;

/**
 * Splits a Vitest config into the text outside its `projects: [...]` array and the object entries inside it
 * (string entries name a directory with its own config, which is checked as its own file; any other entry is reported as unsupported). Quoted text is skipped
 * so brackets and commas inside it cannot confuse the depth count; the config is TypeScript, so this stays textual
 * like the rest of this check.
 */
function splitInlineProjects(source: string): {
  outside: string;
  projects: string[];
  unsupported: string[];
} {
  const open = /\bprojects\s*:\s*\[/u.exec(source);
  if (!open) return { outside: source, projects: [], unsupported: [] };
  const projects: string[] = [];
  let depth = 1;
  let from = open.index + open[0].length;
  let quote = "";
  let end = from;
  for (; end < source.length && depth > 0; end += 1) {
    const char = source.charAt(end);
    if (quote !== "") {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "[" || char === "{" || char === "(") depth += 1;
    else if (char === "]" || char === "}" || char === ")") depth -= 1;
    else if (char === "," && depth === 1) {
      projects.push(source.slice(from, end));
      from = end + 1;
    }
  }
  projects.push(source.slice(from, end - 1));
  const entries = projects.map((entry) => entry.trim()).filter((entry) => entry !== "");
  return {
    outside: source.slice(0, open.index) + source.slice(end),
    projects: entries.filter((entry) => entry.startsWith("{")),
    unsupported: entries.filter(
      (entry) => !entry.startsWith("{") && !/^(?:"[^"]*"|'[^']*')$/u.test(entry),
    ),
  };
}

const RELEASE_COOLDOWN_SECONDS = 259200;
/** Reviewed install-script allow list (METRO-46). Empty: no dependency may run install scripts. */
const REVIEWED_TRUSTED_DEPENDENCIES: readonly string[] = [];
const RENOVATE_FILE = ".github/renovate.json5";

async function readRenovate(root: string): Promise<Record<string, unknown>> {
  try {
    return record(
      Bun.JSON5.parse(await readFile(join(root, RENOVATE_FILE), "utf8")),
      RENOVATE_FILE,
    );
  } catch (error) {
    throw new Error(`${RENOVATE_FILE}: ${String(error)}`, { cause: error });
  }
}

const UNIT_SECONDS: Record<string, number> = {
  minute: 60,
  hour: 3600,
  day: 86400,
  week: 604800,
};

/** Normalizes a Renovate duration such as "3 days" or "72 hours" to seconds. */
export function durationSeconds(duration: string): number {
  const match = /^(\d+) (minute|hour|day|week)s?$/u.exec(duration.trim());
  const unit = match?.[2];
  if (!match || !unit) throw new Error(`Unsupported Renovate duration: ${duration}`);
  return Number(match[1]) * (UNIT_SECONDS[unit] ?? 0);
}

export function validateRuntimes(
  expected: { bun: string; node: string },
  actual: { bun: string; node: string },
): void {
  if (actual.bun !== expected.bun || actual.node !== expected.node) {
    throw new Error(
      `Runtime mismatch: need Bun ${expected.bun} / Node ${expected.node}; got ${actual.bun} / ${actual.node}. Use mise exec --.`,
    );
  }
}
