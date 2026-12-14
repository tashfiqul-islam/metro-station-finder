import { spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { WEB, configSource, routeCostMain } from "./route-cost.ts";
import type { Builder } from "./route-cost.ts";

/** The real builder: `vite build` from the app's config, as the production build runs it. */
const viteBuild: Builder = async (outDir, fixture) => {
  const config = `${outDir}.config.mjs`;
  await writeFile(config, configSource(outDir));
  const vite = join(
    dirname(createRequire(join(WEB, "package.json")).resolve("vite/package.json")),
    "bin",
    "vite.js",
  );
  const run = spawnSync(process.execPath, [vite, "build", "--config", config], {
    cwd: WEB,
    encoding: "utf8",
    env: {
      ...process.env,
      ROUTE_FIXTURE: fixture ? "1" : "0",
      NODE_ENV: "production",
      // As the smoke build: no automated build reads the owner's Maps key.
      VITE_GOOGLE_MAPS_API_KEY: "fake-key-for-tests",
    },
  });
  if (run.status !== 0) throw new Error(`vite build failed:\n${run.stderr}`);
};

if (import.meta.main) process.exitCode = await routeCostMain(viteBuild);
