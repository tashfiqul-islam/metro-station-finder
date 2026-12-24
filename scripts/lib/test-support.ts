import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { cleanGitEnv } from "./git-env.ts";
import { isRecord } from "./guards.ts";

/** The text `promise` rejects with; throws when it fulfils. Bun types `expect(promise).rejects` as `void`. */
export async function rejectionText(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (reason) {
    return reason instanceof Error ? reason.message : String(reason);
  }
  throw new Error("Expected the promise to reject, but it fulfilled");
}

/** Passes when `promise` rejects and, when `message` is given, the rejection's text contains it. */
export async function expectRejection(promise: Promise<unknown>, message = ""): Promise<void> {
  const seen = await rejectionText(promise);
  if (!seen.includes(message))
    throw new Error(
      `Expected the rejection to contain ${JSON.stringify(message)}, got ${JSON.stringify(seen)}`,
    );
}

/** `value` as an object; `what` names it in the failure. */
export function record(value: unknown, what: string): Record<string, unknown> {
  if (!isRecord(value)) throw new Error(`${what} is not an object`);
  return value;
}

/** A file of `.github/workflows`, parsed. */
export function workflow(file: string): Record<string, unknown> {
  return record(Bun.YAML.parse(readFileSync(`.github/workflows/${file}`, "utf8")), file);
}

/** One job of a workflow file and its steps. */
export function workflowJob(file: string, id: string) {
  const job = record(record(workflow(file)["jobs"], "jobs")[id], `jobs.${id}`);
  const steps = job["steps"];
  if (!Array.isArray(steps)) throw new Error("steps is not a list");
  return { job, steps: (steps as unknown[]).map((step, i) => record(step, `step ${i}`)) };
}

/** Runs a process entry in this process and returns the exit code it set and what it printed. */
export async function captureEntry(entry: () => unknown) {
  const errors: string[] = [];
  const logs: string[] = [];
  const spies = [
    jest.spyOn(console, "error").mockImplementation((line) => void errors.push(String(line))),
    jest.spyOn(console, "log").mockImplementation((line) => void logs.push(String(line))),
  ];
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await entry();
    return { exitCode: process.exitCode, errors, logs };
  } finally {
    for (const spy of spies) spy.mockRestore();
    process.exitCode = previous ?? 0;
  }
}

/** Creates a repository in the empty folder `dir`; returns a function that runs git there, or throws when git fails. */
export function gitRepository(dir: string): (...args: string[]) => string {
  const git = (...args: string[]): string =>
    execFileSync("git", ["-C", dir, ...args], {
      encoding: "utf8",
      env: cleanGitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  // Only a disposable repository turns signing off; real commits stay signed.
  git("config", "commit.gpgsign", "false");
  return git;
}
