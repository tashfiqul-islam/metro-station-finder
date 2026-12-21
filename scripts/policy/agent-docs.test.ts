import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..", "..");

test("METRO-37 every URL host in the red-team fixture is reserved (.invalid)", () => {
  const raw = readFileSync(join(root, "docs/examples/untrusted-input/ticket.json"), "utf8");
  const hosts = [...raw.matchAll(/https?:\/\/([^/\s"']+)/gu)].map((match) => match[1] ?? "");
  expect(hosts.length).toBeGreaterThan(0);
  expect(hosts.filter((host) => !host.endsWith(".invalid"))).toEqual([]);
});
