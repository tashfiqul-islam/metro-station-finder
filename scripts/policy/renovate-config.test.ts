import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { isRecord } from "../lib/guards";

// METRO-182: Renovate has no built-in manager for the hk version in hk.pkl or for the mise version the
// workflows install, so two regex managers carry them. These tests run the committed regexes against the real
// files: a pattern that stops matching (or a file that moves) fails here instead of silently going unmanaged.

const RENOVATE = ".github/renovate.json5";

async function renovate(): Promise<Record<string, unknown>> {
  const parsed: unknown = Bun.JSON5.parse(await readFile(resolve(RENOVATE), "utf8"));
  if (!isRecord(parsed)) throw new Error(`${RENOVATE}: expected an object`);
  return parsed;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? (value as unknown[]).filter((v) => typeof v === "string") : [];
}

interface Extracted {
  readonly file: string;
  readonly value: string;
  readonly text: string;
}

/** Applies one regex manager to the repository files its managerFilePatterns select, the way Renovate does. */
async function extract(
  depName: string,
): Promise<{ manager: Record<string, unknown>; hits: Extracted[] }> {
  const managers: unknown = (await renovate())["customManagers"];
  const manager = (Array.isArray(managers) ? (managers as unknown[]) : []).find(
    (entry) => isRecord(entry) && entry["depNameTemplate"] === depName,
  );
  if (!isRecord(manager)) throw new Error(`${RENOVATE}: no customManager for ${depName}`);
  const patterns = strings(manager["managerFilePatterns"]).map(
    (pattern) => new RegExp(pattern.slice(1, -1), "u"),
  );
  const workflows = (await readdir(resolve(".github/workflows"))).map(
    (name) => `.github/workflows/${name}`,
  );
  const files = [...(await readdir(resolve("."))), ...workflows].filter((file) =>
    patterns.some((pattern) => pattern.test(file)),
  );
  const hits: Extracted[] = [];
  for (const file of files) {
    const source = await readFile(resolve(file), "utf8");
    for (const matchString of strings(manager["matchStrings"]))
      for (const match of source.matchAll(new RegExp(matchString, "gmu")))
        hits.push({ file, value: match.groups?.["currentValue"] ?? "", text: match[0] });
  }
  return { manager, hits };
}

async function miseTool(name: string): Promise<string> {
  const toml = Bun.TOML.parse(await readFile(resolve("mise.toml"), "utf8"));
  const tools = isRecord(toml) ? toml["tools"] : undefined;
  const version = isRecord(tools) ? tools[name] : undefined;
  if (typeof version !== "string") throw new Error(`mise.toml tools.${name} is not a string`);
  return version;
}

test("METRO-182 Renovate extends the maintainers' best-practices preset and repeats none of it", async () => {
  const config = await renovate();
  expect(config["extends"]).toEqual(["config:best-practices"]);
  // The dashboard is on in config:recommended already; the explicit cooldown stays (bunfig equality gate).
  expect(config["dependencyDashboard"]).toBeUndefined();
  expect(config["minimumReleaseAge"]).toBe("3 days");
  expect(strings(config["enabledManagers"])).toContain("custom.regex");
});

test("METRO-182 the hk.pkl manager finds the one hk version, equal to the mise.toml pin, and rewrites it in place", async () => {
  const { manager, hits } = await extract("jdx/hk");
  expect(hits.map((hit) => hit.file)).toEqual(["hk.pkl"]);
  expect(hits[0]?.value).toBe(await miseTool("hk"));
  const template = String(manager["autoReplaceStringTemplate"]);
  expect(template.replaceAll("{{{newValue}}}", hits[0]?.value ?? "")).toBe(hits[0]?.text ?? "");
});

test("METRO-182 the mise manager finds every mise-action version and min_version, all one version", async () => {
  const { hits } = await extract("jdx/mise");
  const workflows = (await readdir(resolve(".github/workflows"))).filter((name) =>
    name.endsWith(".yml"),
  );
  let actions = 0;
  for (const name of workflows) {
    const text = await readFile(resolve(".github/workflows", name), "utf8");
    actions += text.split("jdx/mise-action@").length - 1;
  }
  expect(actions).toBeGreaterThan(0);
  expect(hits.filter((hit) => hit.file.startsWith(".github/workflows/"))).toHaveLength(actions);
  expect(hits.some((hit) => hit.file === "mise.toml")).toBe(true);
  expect(new Set(hits.map((hit) => hit.value)).size).toBe(1);
});

test("planning#293 Renovate rebases only a conflicted branch, so a base merge keeps the review record bound", async () => {
  const config = await renovate();
  // The default `auto` resolves to `behind-base-branch` under the strict ruleset: every push to main gave a new
  // head and voided the record. `gh pr update-branch` at merge time makes the branch current with a base merge.
  expect(config["rebaseWhen"]).toBe("conflicted");
  // Automerge lives only in the bounded planning#326 rules, never at the root.
  expect(config["automerge"]).toBeUndefined();
  // A base merge marks the branch modified; ignoring its author would let Renovate overwrite the owner's own fixes.
  expect(config["gitIgnoredAuthors"]).toBeUndefined();
  // A keep-updated label would bring back rebases when behind; a package rule must not override either setting.
  expect(config["keepUpdatedLabel"]).toBeUndefined();
  const rules: unknown = config["packageRules"];
  if (!Array.isArray(rules)) throw new Error(`${RENOVATE}: packageRules is not an array`);
  for (const rule of rules) {
    if (!isRecord(rule)) throw new Error(`${RENOVATE}: a packageRules entry is not an object`);
    expect(rule["rebaseWhen"]).toBeUndefined();
  }
});

test("planning#326 Renovate automerges only non-major devDependency, Actions, tool and lockfile updates, through GitHub auto-merge", async () => {
  const config = await renovate();
  // GitHub auto-merge waits for the ruleset's required checks; Renovate's own branch automerge would not.
  expect(config["automergeType"]).toBe("pr");
  expect(config["platformAutomerge"]).toBe(true);
  const rules: unknown = config["packageRules"];
  if (!Array.isArray(rules)) throw new Error(`${RENOVATE}: packageRules is not an array`);
  const automerging = (rules as unknown[]).filter(
    (rule): rule is Record<string, unknown> => isRecord(rule) && rule["automerge"] !== undefined,
  );
  expect(automerging.map((rule) => [rule["matchManagers"], rule["matchDepTypes"]])).toEqual([
    [["bun"], ["devDependencies"]],
    [["github-actions", "mise", "custom.regex"], undefined],
    [undefined, undefined],
  ]);
  for (const rule of automerging) {
    expect(rule["automerge"]).toBe(true);
    const types = strings(rule["matchUpdateTypes"]);
    // A rule with no update types would match majors too.
    expect(types.length).toBeGreaterThan(0);
    expect(types).not.toContain("major");
  }
  expect(strings(automerging[2]?.["matchUpdateTypes"])).toEqual(["lockFileMaintenance"]);
});

test("planning#296 Renovate holds @babel/core below 8 until a stable React Compiler supports Babel 8 (ADR-0032)", async () => {
  const rules: unknown = (await renovate())["packageRules"];
  if (!Array.isArray(rules)) throw new Error(`${RENOVATE}: packageRules is not an array`);
  // babel-plugin-react-compiler 1.0.0 skips components under Babel 8 and the skip gate fails the build.
  const hold = (rules as unknown[]).find(
    (rule) =>
      isRecord(rule) &&
      JSON.stringify(rule["matchPackageNames"]) === JSON.stringify(["@babel/core"]),
  );
  if (!isRecord(hold)) throw new Error(`${RENOVATE}: no packageRules entry for @babel/core`);
  expect(hold["allowedVersions"]).toBe("<8");
});

test("planning#312 Renovate holds the ubuntu runner below 26 until WebKit passes the smoke on 26.04", async () => {
  const rules: unknown = (await renovate())["packageRules"];
  if (!Array.isArray(rules)) throw new Error(`${RENOVATE}: packageRules is not an array`);
  // On ubuntu-26.04 one theme-change WebKit test failed in four of five smoke shards (PR #351).
  const hold = (rules as unknown[]).find(
    (rule) =>
      isRecord(rule) && JSON.stringify(rule["matchPackageNames"]) === JSON.stringify(["ubuntu"]),
  );
  if (!isRecord(hold)) throw new Error(`${RENOVATE}: no packageRules entry for ubuntu`);
  expect(hold["matchDepTypes"]).toEqual(["github-runner"]);
  const allowed = hold["allowedVersions"];
  if (typeof allowed !== "string")
    throw new Error(`${RENOVATE}: ubuntu allowedVersions is not a string`);
  expect(allowed).toMatch(/^\/.*\/$/u);
  const pattern = new RegExp(allowed.slice(1, -1), "u");
  for (const version of ["22.04", "24.04"]) expect(pattern.test(version), version).toBe(true);
  for (const version of ["26.04", "28.04"]) expect(pattern.test(version), version).toBe(false);
});

test("planning#314 Renovate holds @cloudflare/vite-plugin below 2 while the deploys use Wrangler (ADR-0002)", async () => {
  const rules: unknown = (await renovate())["packageRules"];
  if (!Array.isArray(rules)) throw new Error(`${RENOVATE}: packageRules is not an array`);
  // v2 reads no Wrangler configuration and its builds cannot be deployed by Wrangler (Renovate PR #330).
  const hold = (rules as unknown[]).find(
    (rule) =>
      isRecord(rule) &&
      JSON.stringify(rule["matchPackageNames"]) === JSON.stringify(["@cloudflare/vite-plugin"]),
  );
  if (!isRecord(hold))
    throw new Error(`${RENOVATE}: no packageRules entry for @cloudflare/vite-plugin`);
  expect(hold["allowedVersions"]).toBe("<2");
  expect(strings(hold["description"]).join(" ")).toContain("planning#314");
  // The pin the hold protects: still a 1.x release, so the hold matches what is installed.
  const manifest: unknown = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  const dev = isRecord(manifest) ? manifest["devDependencies"] : undefined;
  expect(isRecord(dev) ? dev["@cloudflare/vite-plugin"] : undefined).toMatch(/^1\.\d+\.\d+$/u);
});

test("planning#316 Renovate embeds no release notes in any PR, so bodies stay under the Reviewer record limit", async () => {
  // Release notes took PR #324, #331 and #361 past the 32,768 guard; one root setting replaces the per-package rules.
  expect((await renovate())["fetchChangeLogs"]).toBe("off");
});

test("planning#286 planning#322 a Renovate body carries the Ticket and Checks sections and no Reviewer section", async () => {
  const footer = (await renovate())["prFooter"];
  if (typeof footer !== "string") throw new Error(`${RENOVATE}: prFooter is not a string`);
  expect(footer).toStartWith(
    "## Ticket\n\n- Ticket ID: metro-station-finder/planning#289\n- Closes ticket: no\n",
  );
  expect(footer).toContain("## Checks run\n");
  expect(footer).toContain("## Checks not run\n");
  expect(footer).not.toContain("## Reviewer");
});

test("planning#304 a regex manager tracks the gcloud version setup-gcloud installs, from Docker Hub tags with release dates", async () => {
  // setup-gcloud downloads the SDK without a lock checksum, so the pinned version is the only control: Renovate
  // must see it. Docker Hub gives each google/cloud-sdk tag a push date, which the 3-day cooldown needs.
  const { manager, hits } = await extract("google/cloud-sdk");
  expect(manager["datasourceTemplate"]).toBe("docker");
  expect(hits.map((hit) => hit.file)).toEqual([".github/workflows/google-quota-drift.yml"]);
  const workflow = await readFile(resolve(".github/workflows/google-quota-drift.yml"), "utf8");
  expect(workflow.split("google-github-actions/setup-gcloud@")).toHaveLength(2);
  expect(hits[0]?.value).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(workflow).toContain(`version: ${hits[0]?.value ?? ""}`);
});
