import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { isRecord } from "../lib/guards";

const config = resolve(".dependency-cruiser.mts");
const parser = pathToFileURL(resolve("scripts/gates/dependency-parser.ts")).href;
const cruiser = resolve("node_modules/dependency-cruiser/bin/dependency-cruiser.mjs");

/** Write `files` into a fresh workspace that mirrors the real one and run the real cruiser CLI on it. */
async function cruiseTree(
  files: Record<string, string>,
  outputTypes: readonly ("err" | "json")[],
): Promise<Record<"err" | "json", { code: number; output: string }>> {
  const root = await mkdtemp(join(tmpdir(), "metro-layering-"));
  try {
    for (const [file, source] of Object.entries(files)) {
      await mkdir(dirname(join(root, file)), { recursive: true });
      await writeFile(join(root, file), source);
    }
    await mkdir(join(root, "apps"), { recursive: true });
    await mkdir(join(root, "packages"), { recursive: true });
    // Mirror the real workspace: node_modules/@metro/<name> links to packages/<name>, whose exports
    // map exposes only src/index.ts, so bare specifiers resolve the way they do in the real tree.
    for (const name of ["core", "contracts"]) {
      if (!existsSync(join(root, "packages", name))) continue;
      await writeFile(
        join(root, "packages", name, "package.json"),
        `{"name":"@metro/${name}","type":"module","exports":{".":"./src/index.ts"}}`,
      );
      await mkdir(join(root, "node_modules", "@metro"), { recursive: true });
      await symlink(
        join(root, "packages", name),
        join(root, "node_modules", "@metro", name),
        "junction",
      );
    }
    // Stand-in third-party packages so resolution succeeds and only layering rules can fire. Each entry sits in
    // dist/, as most real packages' do, so a config that excludes every dist/ folder fails these cases (planning#221).
    for (const name of [
      "hono",
      "react",
      "valibot",
      "vitest",
      "@vis.gl/react-google-maps",
      "@googlemaps/js-api-loader",
    ]) {
      await mkdir(join(root, "node_modules", name, "dist"), { recursive: true });
      await writeFile(
        join(root, "node_modules", name, "package.json"),
        `{"name":"${name}","main":"dist/index.js"}`,
      );
      await writeFile(
        join(root, "node_modules", name, "dist", "index.js"),
        "module.exports = {};\n",
      );
    }
    const results = { err: { code: 0, output: "" }, json: { code: 0, output: "" } };
    for (const outputType of outputTypes) {
      const result = Bun.spawnSync(
        [
          "node",
          "--import",
          parser,
          cruiser,
          "--config",
          config,
          "--output-type",
          outputType,
          "packages",
          "apps",
        ],
        { cwd: root, stdout: "pipe", stderr: "pipe" },
      );
      results[outputType] = {
        code: result.exitCode,
        output: result.stdout.toString() + result.stderr.toString(),
      };
    }
    return results;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/** One tree, one real CLI run: used by the end-to-end tests that check the exit code and the text report. */
const cruise = async (files: Record<string, string>) => (await cruiseTree(files, ["err"])).err;

/*
 * METRO-83. The scenarios below used to cost one tree and one cruiser process each. Every rule is a rule on
 * one edge (from a path pattern to a path pattern), so scenarios cannot disturb each other when each one
 * owns its importing file(s) and the imported targets are shared. All scenarios are written into one tree
 * and cruised once with the same CLI and config (`--output-type json`); a scenario's verdict is the
 * violations whose `from` is one of its own files. A scenario must also show that its importing file was
 * parsed and has at least one resolved dependency, so an unparsed file cannot pass as "no violations".
 * Two tests keep the single-scenario text-report path: the clean tree and "core importing contracts".
 */
const sharedTargets: Record<string, string> = {
  "packages/core/src/index.ts": "export const core = 1;\nexport type Core = number;\n",
  "packages/core/src/stations/station.ts": "export const s = 1;\nexport type S = number;\n",
  "packages/core/tools/helper.ts": "export const h = 1;\n",
  "packages/contracts/src/index.ts": "export const c = 1;\nexport type C = number;\n",
  "packages/contracts/src/internal.ts": "export const i = 1;\nexport type I = number;\n",
  "apps/api/src/app.ts": "export const app = 1;\n",
  "apps/api/src/index.ts": "export const a = 1;\n",
  "apps/web/src/main.ts": "export const m = 1;\n",
};

type Files = Record<string, string>;
const scenarioFiles = new Map<string, Files>();
let scenarioCount = 0;

/** Register a scenario; `build` receives `at(dir)`, a path in `dir` that only this scenario owns. */
function scenario(build: Build): string {
  const id = `s${scenarioCount}`;
  scenarioCount += 1;
  scenarioFiles.set(
    id,
    build((dir) => `${dir}/${id}.ts`),
  );
  return id;
}

interface Verdict {
  /** Set when this scenario's own setup is broken; only this scenario's tests fail, naming the file. */
  readonly error?: string;
  /** Rules with severity "error" that fired on this scenario's files. */
  readonly errorRules: readonly string[];
  /** Every violation of any severity on this scenario's files, as "rule (severity): file". */
  readonly violations: readonly string[];
}

interface Batch {
  readonly verdicts: ReadonlyMap<string, Verdict>;
  /** Violations whose `from` is not a scenario file (a shared target or a future whole-tree rule). */
  readonly unowned: readonly string[];
  readonly exitCode: number;
  readonly errorCount: number;
}

let batch: Promise<Batch> | undefined;

function runBatch(): Promise<Batch> {
  batch ??= (async () => {
    const files: Files = { ...sharedTargets };
    for (const own of scenarioFiles.values()) Object.assign(files, own);
    // The json run gives the per-file verdicts; the err run gives the CLI exit code, which the json reporter
    // does not set (it must equal the error count in the json summary).
    const both = await cruiseTree(files, ["json", "err"]);
    const result = both.json;
    const parsed: unknown = JSON.parse(result.output);
    if (!isRecord(parsed) || !Array.isArray(parsed["modules"]) || !isRecord(parsed["summary"]))
      throw new Error(`unexpected cruiser report: ${result.output.slice(0, 500)}`);
    const modules = new Map<string, number>();
    for (const module of parsed["modules"]) {
      if (isRecord(module) && typeof module["source"] === "string")
        modules.set(
          module["source"],
          Array.isArray(module["dependencies"]) ? module["dependencies"].length : 0,
        );
    }
    const violations: { from: string; rule: string; severity: string }[] = [];
    const reported = parsed["summary"]["violations"];
    if (!Array.isArray(reported)) throw new Error("the cruiser report has no violations list");
    for (const violation of reported) {
      if (!isRecord(violation) || !isRecord(violation["rule"])) continue;
      const { from } = violation;
      const { name, severity } = violation["rule"];
      if (typeof from === "string" && typeof name === "string" && typeof severity === "string")
        violations.push({ from, rule: name, severity });
    }
    const errorCount = parsed["summary"]["error"];
    if (typeof errorCount !== "number") throw new Error("the cruiser report has no error count");
    const verdicts = new Map<string, Verdict>();
    const owned = new Set<string>();
    for (const [id, own] of scenarioFiles) {
      const paths = Object.keys(own);
      for (const path of paths) owned.add(path);
      const broken = paths.find((path) => (modules.get(path) ?? 0) === 0);
      const mine = violations.filter((violation) => paths.includes(violation.from));
      verdicts.set(id, {
        ...(broken === undefined
          ? {}
          : { error: `${broken} was not parsed or has no dependency in the cruiser report` }),
        errorRules: [
          ...new Set(mine.filter((v) => v.severity === "error").map((violation) => violation.rule)),
        ],
        violations: mine.map((v) => `${v.rule} (${v.severity}): ${v.from}`),
      });
    }
    return {
      verdicts,
      unowned: violations
        .filter((violation) => !owned.has(violation.from))
        .map((v) => `${v.rule} (${v.severity}): ${v.from}`),
      exitCode: both.err.code,
      errorCount,
    };
  })();
  return batch;
}

async function verdict(id: string): Promise<Verdict> {
  const found = (await runBatch()).verdicts.get(id);
  if (found === undefined) throw new Error(`unknown scenario ${id}`);
  if (found.error !== undefined) throw new Error(`scenario ${id}: ${found.error}`);
  return found;
}

const LONG = 30000;

test("FND-R6 a clean layered tree passes", async () => {
  const result = await cruise({
    "packages/core/src/index.ts": "export const core = 1;\n",
    "packages/contracts/src/index.ts":
      'import { core } from "../../core/src/index.ts";\nimport "valibot";\nexport const c = core;\n',
    "apps/web/src/main.ts":
      'import type { c } from "../../../packages/contracts/src/index.ts";\nimport "react";\nexport type M = typeof c;\n',
    "apps/api/src/index.ts":
      'import { c } from "../../../packages/contracts/src/index.ts";\nimport "hono";\nexport const a = c;\n',
  });
  expect(result.output).not.toContain("error");
  expect(result.code).toBe(0);
});

test("FND-R6 core importing contracts is rejected", async () => {
  const result = await cruise({
    "packages/core/src/index.ts":
      'import "../../contracts/src/index.ts";\nexport const core = 1;\n',
    "packages/contracts/src/index.ts": "export const c = 1;\n",
  });
  expect(result.code).not.toBe(0);
  expect(result.output).toContain("core-imports-only-core");
});

// METRO-54. The cruiser drops imports TypeScript erases unless tsPreCompilationDeps is on, so the cases also
// guard that option: type-only edges must still be seen. Each rule is proven with every import form once;
// the other subjects of the same rule use one runtime and one erased form.
const forms = {
  value: (s: string, name: string) =>
    `import { ${name} } from "${s}";\nexport const used = ${name};\n`,
  "import type": (s: string, name: string) =>
    `import type { ${name} } from "${s}";\nexport type Used = ${name};\n`,
  "inline type": (s: string, name: string) =>
    `import { type ${name} } from "${s}";\nexport type Used = ${name};\n`,
  "export star": (s: string) => `export * from "${s}";\n`,
  "dynamic import": (s: string) => `export const load = () => import("${s}");\n`,
};
type Form = keyof typeof forms;
const erased: readonly Form[] = ["import type", "inline type"];
const runtime: readonly Form[] = ["value", "export star", "dynamic import"];
const allForms: readonly Form[] = [...runtime, ...erased];
const someForms: readonly Form[] = ["value", "import type"];

function importSource(form: Form, specifier: string, name: string): string {
  return forms[form](specifier, erased.includes(form) ? name.toUpperCase() : name);
}

type Build = (at: (dir: string) => string) => Files;
const one =
  (dir: string, source: string): Build =>
  (at) => ({ [at(dir)]: source });

const CORE_INTERNAL = "../../../packages/core/src/stations/station.ts";
const CONTRACTS_INTERNAL = "../../../packages/contracts/src/internal.ts";
const FEATURE = "apps/web/src/features/nearest-station";

/** [title, scenario, rule that must fire]. */
const rejected: [string, Build, string][] = [
  // METRO-87 (blueprint D10): core concept folders have no direction rules, but a cycle between them fails.
  [
    "METRO-87 a cycle between core concept folders",
    (at) => {
      const name = at("x").split("/").pop() ?? "";
      return {
        [at("packages/core/src/stations")]:
          `import { f } from "../fares/${name}";\nexport const s = f;\n`,
        [at("packages/core/src/fares")]:
          `import { s } from "../stations/${name}";\nexport const f = s;\n`,
      };
    },
    "no-cycles",
  ],
  [
    "FND-R6 core importing a third-party package",
    one("packages/core/src", 'import "valibot";\nexport const core = 1;\n'),
    "core-imports-only-core",
  ],
  // planning#221: the forms scripts/gates/boundaries.ts used to catch. A computed specifier is lint's job
  // (import/no-dynamic-require in .oxlintrc.json), and the manifest and symlink checks live in core-purity.test.ts.
  ...[
    'import { readFileSync } from "node:fs";\nexport const r = readFileSync;\n',
    'import fs = require("node:fs");\nexport const r = fs;\n',
    'export const load = () => import("bun:sqlite");\n',
    'export type FC = typeof import("react");\n',
    'import "hono";\nexport const core = 1;\n',
    'export { a } from "../../../apps/api/src/index.ts";\n',
    'export { h } from "../tools/helper.ts";\n',
  ].map((source): [string, Build, string] => [
    `planning#221 core source: ${source.split("\n")[0] ?? ""}`,
    one("packages/core/src", source),
    "core-imports-only-core",
  ]),
  [
    "planning#221 a core test importing a package other than the test runner",
    (at) => ({ [at("packages/core/src").replace(/\.ts$/u, ".test.ts")]: 'import "hono";\n' }),
    "core-imports-only-core",
  ],
  ...["hono", "react"].map((dependency): [string, Build, string] => [
    `FND-R6 contracts importing ${dependency}`,
    one("packages/contracts/src", `import "${dependency}";\nexport const c = 1;\n`),
    "contracts-imports-only-core-and-schema-library",
  ]),
  [
    "FND-R6 contracts importing an app",
    one(
      "packages/contracts/src",
      'import "../../../apps/api/src/index.ts";\nexport const c = 1;\n',
    ),
    "contracts-imports-only-core-and-schema-library",
  ],
  [
    "FND-R6 web importing an api internal module",
    one("apps/web/src", 'import { app } from "../../api/src/app.ts";\nexport const m = app;\n'),
    "apps-never-import-each-other",
  ],
  [
    "FND-R6 api importing web",
    one("apps/api/src", 'import { m } from "../../web/src/main.ts";\nexport const a = m;\n'),
    "apps-never-import-each-other",
  ],
  // METRO-88: the Maps libraries stay inside apps/web/src/adapters/maps.
  ...allForms.map((form): [string, Build, string] => [
    `METRO-88 a feature ${form} of @vis.gl/react-google-maps`,
    one(FEATURE, importSource(form, "@vis.gl/react-google-maps", "maps")),
    "maps-library-only-in-maps-adapter",
  ]),
  ...someForms.map((form): [string, Build, string] => [
    `METRO-88 a feature ${form} of @googlemaps/js-api-loader`,
    one(FEATURE, importSource(form, "@googlemaps/js-api-loader", "maps")),
    "maps-library-only-in-maps-adapter",
  ]),
  // METRO-89 (ADR-0018): web reaches core only through its public entry.
  ...allForms.map((form): [string, Build, string] => [
    `METRO-89 web ${form} of a core internal module by relative path`,
    one("apps/web/src", importSource(form, CORE_INTERNAL, "s")),
    "web-imports-core-public-entry-only",
  ]),
  // @metro/core's exports map exposes only ".", so a deep path is unresolved rather than a public-entry
  // violation; that rule matches resolved paths. The relative-path form above carries the public-entry hint.
  [
    "METRO-89 web deep import of a core internal path by package name",
    one("apps/web/src", importSource("value", "@metro/core/src/stations/dataset.ts", "s")),
    "no-unresolved",
  ],
  ...allForms.map((form): [string, Build, string] => [
    `METRO-54 web ${form} of a contracts internal module`,
    one("apps/web/src", importSource(form, CONTRACTS_INTERNAL, "i")),
    "contracts-public-entry-only",
  ]),
  ...someForms.map((form): [string, Build, string] => [
    `METRO-54 api ${form} of a contracts internal module`,
    one("apps/api/src", importSource(form, CONTRACTS_INTERNAL, "i")),
    "contracts-public-entry-only",
  ]),
  // The package exports map hides the path, so it surfaces as no-unresolved.
  ...["web", "api"].map((app): [string, Build, string] => [
    `METRO-54 ${app} deep import of a contracts internal path by package name`,
    one(`apps/${app}/src`, importSource("value", "@metro/contracts/src/internal.ts", "i")),
    "no-unresolved",
  ]),
  // planning#195 (ADR-0029): a shell module never imports a screen module, in any form.
  ...allForms.map((form): [string, Build, string] => [
    `planning#195 a shell module ${form} of a feature module`,
    (at) => {
      const name = at("x").split("/").pop() ?? "";
      return {
        [at("apps/web/src/features/nearby")]:
          'import "react";\nexport const n = 1;\nexport type N = number;\n',
        [at("apps/web/src/shell/palette")]: importSource(
          form,
          `../../features/nearby/${name}`,
          "n",
        ),
      };
    },
    "shell-never-imports-features",
  ]),
  // METRO-44 part B (ADR-0019): the browser bundle may know contracts only as types, so valibot stays out.
  ...runtime.map((form): [string, Build, string] => [
    `METRO-44 web ${form} of contracts (types only)`,
    one("apps/web/src", importSource(form, "@metro/contracts", "c")),
    "web-imports-contracts-as-types-only",
  ]),
  [
    "METRO-44 web bare side-effect import of contracts",
    one("apps/web/src", 'import "@metro/contracts";\nexport const b = 1;\n'),
    "web-imports-contracts-as-types-only",
  ],
  [
    "METRO-44 web runtime re-export (export { c } from) of contracts",
    one("apps/web/src", 'export { c } from "@metro/contracts";\n'),
    "web-imports-contracts-as-types-only",
  ],
  // Observed: the cruiser does not mark a typeof import() type expression type-only; stricter, fails closed.
  [
    "METRO-44 web typeof import() type expression of contracts",
    one("apps/web/src", 'export type Contracts = typeof import("@metro/contracts");\n'),
    "web-imports-contracts-as-types-only",
  ],
];

/** [title, scenario]: no violation of any severity. */
const allowed: [string, Build][] = [
  // METRO-89 inverted the old web-never-imports-core-runtime rule: the public entry is allowed in every form.
  ...["../../../packages/core/src/index.ts", "@metro/core"].flatMap((specifier) =>
    allForms.map((form): [string, Build] => [
      `METRO-89 web ${form} of the core public entry ${specifier}`,
      one("apps/web/src", importSource(form, specifier, "core")),
    ]),
  ),
  [
    "planning#195 a shell test file rendering a feature module",
    (at) => {
      const name = at("x").split("/").pop() ?? "";
      return {
        [at("apps/web/src/features/nearby")]: 'import "react";\nexport const n = 1;\n',
        [at("apps/web/src/shell").replace(/\.ts$/u, ".test.ts")]: importSource(
          "value",
          `../features/nearby/${name}`,
          "n",
        ),
      };
    },
  ],
  [
    "METRO-88 the maps adapter importing the Maps library",
    one("apps/web/src/adapters/maps", importSource("value", "@vis.gl/react-google-maps", "maps")),
  ],
  [
    "METRO-54 api runtime value from core",
    one("apps/api/src", importSource("value", "@metro/core", "core")),
  ],
  [
    "METRO-54 api import of the contracts public entry by package name",
    one("apps/api/src", importSource("value", "@metro/contracts", "c")),
  ],
  ...erased.map((form): [string, Build] => [
    `METRO-44 web ${form} of the contracts public entry`,
    one("apps/web/src", importSource(form, "@metro/contracts", "c")),
  ]),
  [
    "METRO-44 web export type { C } from contracts",
    one("apps/web/src", 'export type { C } from "@metro/contracts";\n'),
  ],
  // Tests are exempt: they check the built payload against the runtime schema.
  ...[".test.ts", ".test.tsx"].map((extension): [string, Build] => [
    `METRO-44 a web ${extension} file importing contracts at runtime`,
    (at) => ({
      [at("apps/web/src").replace(/\.ts$/u, extension)]: importSource(
        "value",
        "@metro/contracts",
        "c",
      ),
    }),
  ]),
  [
    "planning#221 a core test importing the test runner",
    (at) => ({
      [at("packages/core/src").replace(/\.ts$/u, ".test.ts")]:
        'import { test } from "vitest";\nexport const t = test;\n',
    }),
  ],
  [
    "METRO-54 contracts modules importing each other internally",
    one("packages/contracts/src", 'import { i } from "./internal.ts";\nexport const c = i;\n'),
  ],
];

for (const [title, build, rule] of rejected) {
  const id = scenario(build);
  test(
    `${title} is rejected`,
    async () => {
      expect((await verdict(id)).errorRules).toContain(rule);
    },
    LONG,
  );
}

for (const [title, build] of allowed) {
  const id = scenario(build);
  test(
    `${title} is allowed`,
    async () => {
      expect((await verdict(id)).violations).toEqual([]);
    },
    LONG,
  );
}

// METRO-83 guards for the batched tree.
test(
  "METRO-83 the batch CLI exit code equals the error count in its report",
  async () => {
    const { exitCode, errorCount } = await runBatch();
    expect(errorCount).toBeGreaterThan(0);
    expect(exitCode).toBe(errorCount);
  },
  LONG,
);

test(
  "METRO-83 no violation in the batch comes from outside the scenario files",
  async () => {
    expect((await runBatch()).unowned).toEqual([]);
  },
  LONG,
);
