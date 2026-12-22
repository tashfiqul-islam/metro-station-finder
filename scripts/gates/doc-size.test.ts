import { readdir, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

// planning#338: the size caps that docs/README.md states. Bytes, as stored.
const ROOT = resolve(import.meta.dir, "../..");

async function oversized(folder: string, limit: number): Promise<string[]> {
  const names = (await readdir(join(ROOT, folder))).filter((name) => name.endsWith(".md"));
  expect(names.length).toBeGreaterThan(0);
  const sizes = await Promise.all(
    names.map(async (name) => [name, (await stat(join(ROOT, folder, name))).size] as const),
  );
  return sizes
    .filter(([, size]) => size > limit)
    .map(([name, size]) => `${folder}/${name}: ${String(size)} bytes`);
}

test("planning#338 AGENTS.md stays at most 8,192 bytes", async () => {
  expect((await stat(join(ROOT, "AGENTS.md"))).size).toBeLessThanOrEqual(8192);
});

test("planning#338 each guide in docs/agents stays at most 6,144 bytes", async () => {
  expect(await oversized("docs/agents", 6144)).toEqual([]);
});

test("planning#338 each runbook in docs/runbooks stays at most 12,288 bytes", async () => {
  expect(await oversized("docs/runbooks", 12_288)).toEqual([]);
});
