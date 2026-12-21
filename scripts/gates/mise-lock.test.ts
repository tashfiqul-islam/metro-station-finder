import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards";
import { expectRejection } from "../lib/test-support";
import { validateConfiguration } from "./configuration";

type Edits = { "mise.toml"?: (s: string) => string; "mise.lock"?: (s: string) => string };

async function withFixture(
  edits: Edits,
  run: (root: string) => Promise<void>,
  prepare?: (root: string) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "metro-lock-"));
  try {
    for (const file of ["package.json", "mise.toml", "mise.lock", "bunfig.toml"])
      await cp(resolve(file), join(root, file));
    await cp(resolve(".mise"), join(root, ".mise"), { recursive: true });
    await mkdir(join(root, ".github"));
    await cp(resolve(".github/renovate.json5"), join(root, ".github/renovate.json5"));
    for (const [file, edit] of Object.entries(edits)) {
      const path = join(root, file);
      const before = await readFile(path, "utf8");
      const next = edit(before);
      // A stale literal makes the edit a no-op, and the case then fails on an unrelated check.
      if (next === before) throw new Error(`${file}: the fixture edit changed nothing`);
      await writeFile(path, next);
    }
    await prepare?.(root);
    await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("METRO-45 the tracked mise.lock covers exactly the tools in mise.toml", async () => {
  const lock = Bun.TOML.parse(await readFile(resolve("mise.lock"), "utf8"));
  const mise = Bun.TOML.parse(await readFile(resolve("mise.toml"), "utf8"));
  if (!isRecord(lock) || !isRecord(lock["tools"]) || !isRecord(mise) || !isRecord(mise["tools"]))
    throw new Error("mise.lock or mise.toml has no tools table");
  expect(new Set(Object.keys(lock["tools"]))).toEqual(new Set(Object.keys(mise["tools"])));
  await validateConfiguration(resolve("."));
});

test("METRO-45 every workflow that uses jdx/mise-action installs tools in locked mode", async () => {
  const dir = resolve(".github/workflows");
  const files = (await readdir(dir)).filter((file) => /\.ya?ml$/u.test(file));
  let withMise = 0;
  for (const file of files) {
    const text = await readFile(join(dir, file), "utf8");
    if (!text.includes("jdx/mise-action@")) continue;
    withMise += 1;
    const workflow = Bun.YAML.parse(text);
    const env = isRecord(workflow) ? workflow["env"] : undefined;
    if (!isRecord(env) || env["MISE_LOCKED"] !== "1")
      throw new Error(`${file}: workflow-level env MISE_LOCKED: "1" is required`);
    expect(text).not.toContain("--no-locked");
  }
  expect(withMise).toBeGreaterThanOrEqual(7);
});

test("METRO-45 every mise-action pins the mise version that wrote the lock", async () => {
  const lock = await readFile(resolve("mise.lock"), "utf8");
  expect(lock).toContain("lockfile_version = 3");
  // mise.toml min_version is the one place the version is written; Renovate moves it with every workflow input
  // (scripts/policy/renovate-config.test.ts), so no literal here goes stale.
  const minVersion = /^min_version = "([^"]+)"/mu.exec(
    await readFile(resolve("mise.toml"), "utf8"),
  );
  expect(minVersion?.[1]).toMatch(/^\d{4}\.\d+\.\d+$/u);
  const dir = resolve(".github/workflows");
  for (const file of await readdir(dir)) {
    const text = await readFile(join(dir, file), "utf8");
    for (const match of text.matchAll(/jdx\/mise-action@[^\n]*\n\s+with:\n\s+version: (\S+)/gu))
      expect(match[1]).toBe(minVersion?.[1]);
  }
});

test("METRO-45 CODEOWNERS covers the lock and its sidecar", async () => {
  const owners = await readFile(resolve(".github/CODEOWNERS"), "utf8");
  expect(owners).toMatch(/^\/mise\.lock @tashfiqul-islam$/mu);
  expect(owners).toMatch(/^\/\.mise\/ @tashfiqul-islam$/mu);
});

const lock = (edit: (s: string) => string): Edits => ({ "mise.lock": edit });
const toml = (edit: (s: string) => string): Edits => ({ "mise.toml": edit });
// Versions come from the tracked mise.toml, so a Renovate bump does not turn the fixture edits into no-ops.
const MISE_TOML = await readFile(resolve("mise.toml"), "utf8");
function pin(tool: string): string {
  const version = new RegExp(`^${tool} = "([^"]+)"`, "mu").exec(MISE_TOML)?.[1];
  if (version === undefined) throw new Error(`mise.toml pins no ${tool}`);
  return version;
}
const PKL = pin("pkl");
const GITLEAKS = pin("gitleaks");
const NODE = pin("node");
const NODE_URL = `https://nodejs.org/dist/v${NODE}/node-v${NODE}-linux-x64`;
const GITLEAKS_URL = `https://github.com/gitleaks/gitleaks/releases/download/v${GITLEAKS}/gitleaks_${GITLEAKS}_linux_x64`;
const SYFT = (s: string) => s.replace(`pkl = "${PKL}"`, `pkl = "${PKL}"\nsyft = "1.44.0"`);

const CASES: readonly (readonly [
  name: string,
  edits: Edits,
  message: string,
  prepare?: (root: string) => Promise<void>,
])[] = [
  [
    "METRO-45 a platform URL without the pinned version",
    lock((s) =>
      s.replace(
        GITLEAKS_URL,
        "https://github.com/gitleaks/gitleaks/releases/download/latest/gitleaks_linux_x64",
      ),
    ),
    "gitleaks linux-x64 url",
  ],
  [
    "METRO-45 a platform URL over http",
    lock((s) => s.replace(NODE_URL, NODE_URL.replace("https:", "http:"))),
    "node linux-x64 url",
  ],
  [
    "METRO-45 a platform URL on another host",
    lock((s) => s.replace(NODE_URL, NODE_URL.replace("nodejs.org", "evil.example"))),
    "node linux-x64 url",
  ],
  [
    "METRO-92 a platform URL that cannot be parsed",
    lock((s) => s.replace(GITLEAKS_URL, "not a url")),
    "gitleaks linux-x64 url: not a URL",
  ],
  [
    "METRO-45 a backend that differs from the reviewed one",
    lock((s) => s.replace('backend = "aqua:apple/pkl"', 'backend = "github:evil/pkl"')),
    "pkl backend",
  ],
  [
    "METRO-92 a tool whose backend has not been reviewed",
    {
      "mise.toml": SYFT,
      "mise.lock": (s) =>
        `${s}\n[[tools.syft]]\nversion = "1.44.0"\nspecifiers = ["1.44.0"]\nbackend = "aqua:anchore/syft"\n`,
    },
    "syft backend is not reviewed",
  ],
  [
    "METRO-45 a specifier that differs from the mise.toml pin",
    lock((s) => s.replace(`specifiers = ["${PKL}"]`, 'specifiers = ["latest"]')),
    "pkl specifiers",
  ],
  [
    "METRO-45 a sidecar whose content does not match the recorded digest",
    {},
    "npm:renovate digest",
    async (root) => {
      // planning#313: read the sidecar folder from the lock, so a Renovate bump does not break the fixture.
      const dir = /aube = \{ path = "([^"]+)"/u.exec(
        await readFile(join(root, "mise.lock"), "utf8"),
      )?.[1];
      if (dir === undefined) throw new Error("mise.lock records no npm:renovate sidecar path");
      const sidecar = join(root, dir, "aube-lock.yaml");
      await writeFile(sidecar, (await readFile(sidecar, "utf8")) + "# tampered\n");
    },
  ],
  [
    "METRO-45 a digest that is not sha256",
    lock((s) => s.replace('digest = "sha256:', 'digest = "blake3:')),
    "npm:renovate digest",
  ],
  ...["../outside", "/etc/passwd", "C:/Windows", ".mise/locks/../../etc"].map(
    (path) =>
      [
        `METRO-45 a dependency graph path that leaves .mise/locks: ${path}`,
        lock((s) => s.replace(/path = "[^"]+"/u, `path = "${path}"`)),
        "npm:renovate path",
      ] as const,
  ),
  [
    "METRO-45 a trust exception that mise.toml and mise.lock do not share",
    lock((s) => s.replace("@yarnpkg/libzip@3.2.2", "@yarnpkg/libzip@3.2.3")),
    "trust_policy_excludes",
  ],
  [
    "METRO-45 a lock without the recorded trust exception",
    lock((s) =>
      s.replace(
        /\[tools\."npm:renovate"\.options\]\r?\ntrust_policy_excludes = [^\r\n]*\r?\n/u,
        "",
      ),
    ),
    "trust_policy_excludes",
  ],
  [
    "METRO-92 recorded trust exceptions that are not JSON",
    lock((s) =>
      s.replace(
        `trust_policy_excludes = '["@yarnpkg/libzip@3.2.2"]'`,
        "trust_policy_excludes = '[nope'",
      ),
    ),
    "trust_policy_excludes is not JSON",
  ],
  ["METRO-45 garbage lock content", lock(() => "{ this is not toml ["), "mise.lock"],
  [
    "METRO-45 a duplicate tool entry in mise.lock",
    lock((s) =>
      s.replace(
        `[[tools.pkl]]\nversion = "${PKL}"`,
        `[[tools.pkl]]\nversion = "${PKL}"\nbackend = "aqua:apple/pkl"\nspecifiers = ["${PKL}"]\n\n[[tools.pkl]]\nversion = "${PKL}"`,
      ),
    ),
    "pkl",
  ],
  [
    "METRO-45 a duplicate table in mise.lock",
    lock((s) =>
      s.replace(
        '[tools.pkl."platforms.linux-x64"]',
        '[tools.pkl."platforms.linux-x64"]\n[tools.pkl."platforms.linux-x64"]',
      ),
    ),
    "mise.lock",
  ],
  ["METRO-45 a missing mise.lock", {}, "mise.lock", (root) => rm(join(root, "mise.lock"))],
  [
    "METRO-45 a mise.lock version that differs from mise.toml",
    lock((s) => s.replace(`[[tools.pkl]]\nversion = "${PKL}"`, '[[tools.pkl]]\nversion = "0.0.0"')),
    "pkl",
  ],
  ["METRO-45 a tool in mise.toml that mise.lock does not record", toml(SYFT), "syft"],
  [
    "METRO-92 a lock entry for a tool that mise.toml no longer pins",
    toml((s) => s.replace(/^pkl = "[^"]+"\r?\n/mu, "")),
    "mise.lock records pkl",
  ],
  [
    "METRO-45 a missing actionlint platform entry",
    lock((s) => s.replace(/\[tools\.actionlint\."platforms\.linux-x64"\][^[]*/u, "")),
    "actionlint linux-x64",
  ],
  [
    "METRO-45 a pkl platform entry without a checksum",
    lock((s) =>
      s.replace(/(\[tools\.pkl\."platforms\.windows-x64"\]\r?\n)checksum = [^\r\n]+\r?\n/u, "$1"),
    ),
    "pkl windows-x64",
  ],
  [
    "METRO-45 an npm tool whose dependency graph sidecar is missing",
    {},
    "npm:renovate",
    (root) => rm(join(root, ".mise"), { recursive: true }),
  ],
  [
    "METRO-45 an npm tool without a recorded dependency graph",
    lock((s) => s.replace(/^aube = [^\r\n]+\r?\n/mu, "")),
    "npm:renovate",
  ],
  [
    "METRO-45 mise.toml without the lockfile setting",
    toml((s) => s.replace("lockfile = true\n", "")),
    "settings.lockfile",
  ],
  [
    "METRO-182 mise.toml without tool_config.locked",
    toml((s) => s.replace(/\[tool_config\]\nlocked = true\n\n/u, "")),
    "tool_config.locked",
  ],
  [
    "METRO-182 mise.toml without a hard min_version",
    toml((s) => s.replace(/^min_version = [^\r\n]+\r?\n/mu, "")),
    "min_version",
  ],
  [
    "METRO-45 mise.toml that does not lock both supported platforms",
    toml((s) => s.replace(/lockfile_platforms = [^\r\n]+\r?\n/u, "")),
    "lockfile_platforms",
  ],
];

for (const [name, edits, message, prepare] of CASES)
  test(`rejects ${name}`, () =>
    withFixture(
      edits,
      async (root) => {
        await expectRejection(validateConfiguration(root), message);
      },
      prepare,
    ));
