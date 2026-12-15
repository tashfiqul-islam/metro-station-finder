import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/**
 * METRO-167: `scripts/` holds one folder per concern, and every `.ts` file sits directly in one of them
 * (`scripts/<folder>/<file>.ts`).
 */
function layoutProblems(root: string): string[] {
  const found: string[] = [];
  for (const raw of readdirSync(root, { recursive: true, encoding: "utf8" })) {
    const path = raw.replaceAll("\\", "/");
    if (!path.endsWith(".ts")) continue;
    const depth = path.split("/").length;
    if (depth === 1)
      found.push(`scripts/${path} sits directly in scripts/; move it into a concern folder`);
    if (depth > 2) found.push(`scripts/${path} is deeper than scripts/<folder>/<file>`);
  }
  return found;
}

function fixture(files: readonly string[]): string {
  const root = mkdtempSync(join(tmpdir(), "metro-layout-"));
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "");
  }
  return root;
}

test("the real scripts folder follows the layout", () => {
  expect(layoutProblems(resolve(import.meta.dir, ".."))).toEqual([]);
});

test("a .ts file directly in scripts/ and one nested too deep are named", () => {
  const root = fixture(["zz-stray.ts", "gates/ok.ts", "gates/deep/x.ts", "gates/data.json"]);
  try {
    expect(new Set(layoutProblems(root))).toEqual(
      new Set([
        "scripts/gates/deep/x.ts is deeper than scripts/<folder>/<file>",
        "scripts/zz-stray.ts sits directly in scripts/; move it into a concern folder",
      ]),
    );
  } finally {
    rmSync(root, { recursive: true });
  }
});
