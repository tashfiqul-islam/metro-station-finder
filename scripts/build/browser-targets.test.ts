import { readFileSync } from "node:fs";
import { join } from "node:path";

import { BROWSER_TARGETS } from "./browser-targets.ts";

/** planning#171 AC3: the ADR states the targets and `build.target` uses exactly them. */
const root = join(import.meta.dir, "..", "..");
const adr = readFileSync(join(root, "docs/adr/0031-browser-support-matrix.md"), "utf8");
const viteConfig = readFileSync(join(root, "apps/web/vite.config.ts"), "utf8");

test("planning#171 the ADR's target line lists exactly the build targets", () => {
  const line = /^- Targets: (.+)\.$/mu.exec(adr)?.[1];
  if (line === undefined) throw new Error("ADR-0031 has no '- Targets: ...' line");
  expect([...line.matchAll(/`([^`]+)`/gu)].map((match) => match[1])).toEqual(BROWSER_TARGETS);
});

test("planning#171 the app build uses the matrix as build.target", () => {
  expect(viteConfig).toContain("build: { manifest: true, target: BROWSER_TARGETS }");
});
