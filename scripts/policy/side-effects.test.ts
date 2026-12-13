import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "../lib/guards";

// METRO-182: packages/* are pure libraries that apps import through their one public entry. `sideEffects: false`
// lets Vite and Rolldown drop a module nothing uses (the Worker bundles contracts). A package that grows an
// import-time effect (a global registration, a polyfill) must drop the flag on purpose, in the same change.
const packages = join(import.meta.dir, "../../packages");

for (const name of readdirSync(packages)) {
  test(`METRO-182 packages/${name} declares sideEffects: false`, () => {
    const manifest: unknown = JSON.parse(
      readFileSync(join(packages, name, "package.json"), "utf8"),
    );
    expect(isRecord(manifest) ? manifest["sideEffects"] : undefined).toBe(false);
  });
}
