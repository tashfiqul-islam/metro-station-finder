import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

for (const [extension, source] of [
  ["json", '{"value":1}'],
  ["jsonc", '{/* comment */"value":1}'],
  ["toml", '[tools]\nbun="1.4.4"'],
] as const) {
  test(`formatter ${extension}: rejects, writes, checks without writes, idempotent`, async () => {
    // The OS temp directory, not `.local/`: editors scanning the workspace make removal fail with EBUSY (planning#228).
    const root = await mkdtemp(join(tmpdir(), "format-"));
    const path = join(root, `config.${extension}`);
    // The fixture is outside the repository, so name the repository config explicitly: oxfmt looks for it
    // from the formatted file's directory (https://oxc.rs/docs/guide/usage/formatter/config.html).
    const config = resolve(".oxfmtrc.json");
    const run = (mode: string) => Bun.spawnSync(["bun", "run", "oxfmt", "-c", config, mode, path]);
    try {
      await writeFile(path, source);
      expect(run("--check").exitCode).not.toBe(0);
      expect(await readFile(path, "utf8")).toBe(source);
      expect(run("--write").exitCode).toBe(0);
      const formatted = await readFile(path, "utf8");
      expect(run("--check").exitCode).toBe(0);
      expect(await readFile(path, "utf8")).toBe(formatted);
      expect(run("--write").exitCode).toBe(0);
      expect(await readFile(path, "utf8")).toBe(formatted);
      await writeFile(path, extension === "toml" ? "[broken" : "{ broken");
      expect(run("--check").exitCode).not.toBe(0);
    } finally {
      await rm(root, { recursive: true });
    }
  }, 30000);
}
