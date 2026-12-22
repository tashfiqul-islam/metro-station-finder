import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { isRecord } from "../lib/guards";

/**
 * The `imports` script from package.json with its repository paths made absolute, so it can run with the
 * fixture as its working directory: dependency-cruiser resolves its argument against the working directory.
 */
async function importGate(): Promise<string[]> {
  const manifest: unknown = JSON.parse(await readFile("package.json", "utf8"));
  const scripts = isRecord(manifest) ? manifest["scripts"] : undefined;
  const script = isRecord(scripts) ? scripts["imports"] : undefined;
  if (typeof script !== "string") throw new Error("package.json scripts.imports is missing");
  return script.split(" ").map((token, index, tokens) => {
    if (index === 0 || token.startsWith("-")) return token;
    // Node takes an `--import` target as a module specifier, so an absolute Windows path must be a URL.
    return tokens[index - 1] === "--import" ? pathToFileURL(resolve(token)).href : resolve(token);
  });
}

test("the import gate rejects a cycle and an unresolved import", async () => {
  // Outside the repository: editors hold handles on new workspace folders, so removal fails with EBUSY (planning#228).
  const root = await mkdtemp(join(tmpdir(), "metro-gates-"));
  try {
    await writeFile(join(root, "a.ts"), 'import "./b";\nimport "./absent";');
    await writeFile(join(root, "b.ts"), 'import "./a";');
    const result = Bun.spawnSync([...(await importGate()), "."], { cwd: root });
    const output = result.stdout.toString() + result.stderr.toString();
    expect(output).toContain("no-cycles");
    expect(output).toContain("no-unresolved");
    expect(result.exitCode).not.toBe(0);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
