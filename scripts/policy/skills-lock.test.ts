import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..", "..");
const HOME_PATH = /[A-Za-z]:[\\/]+Users|\/home\/|\/Users\//u;

test("METRO-51 the skills lock records no user home path", () => {
  expect(readFileSync(join(root, "docs/agents/skills.lock.json"), "utf8")).not.toMatch(HOME_PATH);
  for (const path of ["C:\\Users\\x", "/home/x", "/Users/x"]) expect(path).toMatch(HOME_PATH);
});
