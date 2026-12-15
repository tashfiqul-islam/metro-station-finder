import { join } from "node:path";

import { type Plugin, resolveConfig } from "vite";

import { expectRejection } from "../lib/test-support.ts";
import { BROWSER_TARGETS } from "./browser-targets.ts";
import { MAPS_KEY_NAME, REQUIRE_MAPS_KEY_FLAG } from "./maps-key.ts";

/**
 * planning#171 review: what the real `apps/web/vite.config.ts` resolves to, so removing or mis-scoping a setting
 * fails `check`. The browser matrix (ADR-0031) applies to the client only; the Worker keeps the target the
 * Cloudflare plugin sets. The React Compiler gate (ADR-0032) is wired in: its options reach the compiler and its
 * plugin fails the build on a skipped component.
 */
const web = join(import.meta.dir, "..", "..", "apps", "web");
const config = await resolveConfig(
  { configFile: join(web, "vite.config.ts"), root: web, logLevel: "silent" },
  "build",
  "production",
);

const plugin = (name: string): Plugin => {
  const found = config.plugins.find((candidate) => candidate.name === name);
  if (found === undefined) throw new Error(`apps/web/vite.config.ts has no plugin ${name}`);
  return found;
};

test("planning#171 the client builds for the browser matrix and the Worker keeps the Cloudflare plugin's target", () => {
  expect(config.environments["client"]?.build.target).toEqual(BROWSER_TARGETS);
  expect(config.environments["client"]?.build.cssTarget).toEqual(BROWSER_TARGETS);
  const workers = Object.entries(config.environments).filter(([name]) => name !== "client");
  expect(workers.length).toBe(1);
  // @cloudflare/vite-plugin 1.72.1 sets es2026 for the Worker; no browser target may be merged into it.
  expect(workers.map(([, environment]) => environment.build.target)).toEqual(["es2026"]);
});

test("planning#185 the client build injects no modulepreload polyfill (ADR-0031 note), and keeps dependency preloading", () => {
  const preload = config.environments["client"]?.build.modulePreload;
  // Only the polyfill is off: dependency preloading itself stays on (`modulePreload: false` would turn it off).
  expect(preload).not.toBe(false);
  expect(preload).toMatchObject({ polyfill: false });
});

test("planning#265 a dynamic import's preload list leaves out its importer's static imports: both halves are wired", () => {
  const preload = config.environments["client"]?.build.modulePreload;
  expect(preload === false ? undefined : preload?.resolveDependencies).toBeInstanceOf(Function);
  expect(plugin("metro-preload-deps").apply).toBe("build");
});

test("METRO-182 only the client emits the manifest bundle:check reads; the Worker build has none", () => {
  expect(config.environments["client"]?.build.manifest).toBe(true);
  const workers = Object.entries(config.environments).filter(([name]) => name !== "client");
  expect(workers.map(([, environment]) => environment.build.manifest)).toEqual([false]);
});

/** Calls a plugin hook the way Vite does: a hook is a function or an object with a `handler`. */
async function callHook(hook: unknown, self: object, ...args: unknown[]): Promise<unknown> {
  const handler: unknown =
    typeof hook === "object" && hook !== null && "handler" in hook ? hook.handler : hook;
  if (typeof handler !== "function") throw new Error("expected a hook function");
  const result: unknown = await Reflect.apply(handler, self, args);
  return result;
}

const broken = `
import { useState } from "react";
export function Broken({ on }: { on: boolean }) {
  if (on) {
    const [count] = useState(0);
    return <p>{count}</p>;
  }
  return null;
}
`;

test("planning#171 the React Compiler gate is wired in: a skipped component fails the real build's gate", async () => {
  const gate = plugin("metro-react-compiler-gate");
  expect(gate.apply).toBe("build");
  const babel = plugin("@rolldown/plugin-babel");
  const client = config.environments["client"];
  if (client === undefined) throw new Error("no client environment");
  // Drive the hooks Vite calls for the client environment, then the transform, with the config's own options.
  const environment = { name: "client", config: { ...client, consumer: "client" } };
  expect(await callHook(babel.applyToEnvironment, babel, environment)).toBe(true);
  await callHook(babel.transform, { environment }, broken, join(web, "src", "Broken.tsx"), {
    moduleType: "tsx",
  });
  await expectRejection(
    callHook(gate.buildEnd, {}),
    "Broken.tsx:3 CompileError: Hooks must always be called",
  );
}, 30000);

const resolveProduction = () =>
  resolveConfig(
    { configFile: join(web, "vite.config.ts"), root: web, logLevel: "silent" },
    "build",
    "production",
  );

test("planning#173 the real config fails a build with a blank key only when the deploy flag is set", async () => {
  const saved = { flag: process.env[REQUIRE_MAPS_KEY_FLAG], key: process.env[MAPS_KEY_NAME] };
  // A process variable beats the root `.env`, so a blank one makes the result independent of the owner's file.
  process.env[MAPS_KEY_NAME] = "";
  try {
    delete process.env[REQUIRE_MAPS_KEY_FLAG];
    await resolveProduction();
    process.env[REQUIRE_MAPS_KEY_FLAG] = "1";
    await expectRejection(resolveProduction(), `${MAPS_KEY_NAME} is missing or blank`);
    process.env[MAPS_KEY_NAME] = "fake-key-for-tests";
    await resolveProduction();
  } finally {
    for (const [name, value] of [
      [REQUIRE_MAPS_KEY_FLAG, saved.flag],
      [MAPS_KEY_NAME, saved.key],
    ] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}, 30000);
