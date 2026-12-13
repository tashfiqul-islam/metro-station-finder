import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { isRecord } from "../lib/guards.ts";

const root = resolve(import.meta.dir, "..", "..");
const read = (file: string): string => readFileSync(join(root, file), "utf8");

/** Guides the AGENTS.md trigger table must link; an empty list means every one is routed. */
function missingRoutes(agents: string, required: readonly string[]): string[] {
  const lines = agents.split(/\r?\n/u);
  const header = lines.findIndex((line) => /^\|\s*Trigger\s*\|/u.test(line));
  if (header === -1) return [...required];
  const after = lines.slice(header).findIndex((line) => !line.startsWith("|"));
  const table = lines.slice(header, after === -1 ? undefined : header + after).join("\n");
  return required.filter((guide) => !table.includes(`](docs/agents/${guide}.md`));
}

const REQUIRED = ["security", "untrusted-input", "workflow", "testing", "quality-gates"];

test("METRO-51 the AGENTS.md trigger table routes every required guide", () => {
  expect(missingRoutes(read("AGENTS.md"), REQUIRED)).toEqual([]);
});

test("METRO-51 a guide linked only outside the trigger table counts as missing", () => {
  const agents =
    "See [Security](docs/agents/security.md).\n\n| Trigger | Read |\n| --- | --- |\n| Tests | [Testing](docs/agents/testing.md) |\n";
  expect(missingRoutes(agents, ["security", "testing"])).toEqual(["security"]);
  expect(missingRoutes("no table", ["testing"])).toEqual(["testing"]);
});

const HOME_PATH = /[A-Za-z]:[\\/]+Users|\/home\/|\/Users\//u;

test("METRO-51 the skills lock names its agent and records no home path", () => {
  const text = read("docs/agents/skills.lock.json");
  const lock: unknown = JSON.parse(text);
  expect(isRecord(lock) ? lock["agent"] : undefined).toBe("claude-code");
  expect(text).not.toMatch(HOME_PATH);
  for (const path of ["C:\\\\Users\\\\x", "/home/x", "/Users/x"]) expect(path).toMatch(HOME_PATH);
});

test("METRO-37 every URL host in the red-team fixture is reserved (.invalid)", () => {
  const raw = read("docs/examples/untrusted-input/ticket.json");
  const hosts = [...raw.matchAll(/https?:\/\/([^/\s"']+)/gu)].map((match) => match[1] ?? "");
  expect(hosts.length).toBeGreaterThan(0);
  expect(hosts.filter((host) => !host.endsWith(".invalid"))).toEqual([]);
});
