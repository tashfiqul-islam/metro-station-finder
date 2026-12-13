import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DATASET, dataSourceDecision, dataSourceMain } from "./data-source.ts";

const touched = [DATASET, "docs/a.md"];
const other = ["scripts/x.ts", "packages/core/src/stations/dataset.test.ts"];

test("METRO-201 a PR that leaves dataset.ts alone needs no source", () => {
  expect(dataSourceDecision("no source here", other).ok).toBe(true);
  expect(dataSourceDecision(undefined, []).ok).toBe(true);
});

test("METRO-201 a PR that changes dataset.ts fails without a Source line", () => {
  for (const body of [
    undefined,
    "",
    "Changed some fares.",
    "Source:",
    "Source: none",
    "Source: ftp://example.test/fares",
    "Source: https://",
    "Source: https://:",
    "Source: javascript:alert(1)",
    "See https://example.test/fares for the source",
    "<!-- Source: https://example.test/fares -->",
    "```\nSource: https://example.test/fares\n```",
    "Resource: https://example.test/fares",
    "    Source: https://example.test/fares",
    "\tSource: https://example.test/fares",
    "- item\n\n    Source: https://example.test/fares",
    "> > > Source:",
  ])
    expect(dataSourceDecision(body, touched), String(body)).toMatchObject({ ok: false });
});

test("METRO-201 a PR that changes dataset.ts passes with a Source line holding an http(s) URL", () => {
  for (const body of [
    "Source: https://example.test/fares",
    "source: http://example.test/fares#t=1",
    "## Data\n\n- Source: https://example.test/fares (retrieved 2026-12-14)\n",
    "Fares.\r\n  Source: <https://example.test/fares>\r\n",
    "   Source: https://example.test/fares",
    "> Source: https://example.test/fares",
    "> > Source: https://example.test/fares",
    "**Source:** https://example.test/fares",
    "**Source**: https://example.test/fares",
    "- **Source:** https://example.test/fares",
    "> **Source:** <https://example.test/fares>",
    "<!-- note -->\nSource: https://example.test/a, https://example.test/b",
  ])
    expect(dataSourceDecision(body, touched), body).toMatchObject({ ok: true });
});

/** Read through a function so TypeScript does not narrow it to the value just assigned. */
function currentExit(): number | string | null | undefined {
  return process.exitCode;
}

const A = "a".repeat(40);
const B = "b".repeat(40);

/** Runs the process entry on an event payload file; returns what it printed and the exit code it set. */
async function runMain(
  event: unknown,
  paths: string[],
): Promise<{ errors: string[]; logs: string[]; exitCode: number; asked: string[][] }> {
  const dir = await mkdtemp(join(tmpdir(), "metro201-"));
  const file = join(dir, "event.json");
  const errors: string[] = [];
  const logs: string[] = [];
  const asked: string[][] = [];
  const error = jest.spyOn(console, "error").mockImplementation((line: string) => {
    errors.push(line);
  });
  const log = jest.spyOn(console, "log").mockImplementation((line: string) => {
    logs.push(line);
  });
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    await writeFile(file, typeof event === "string" ? event : JSON.stringify(event));
    dataSourceMain(file, (base, head) => {
      asked.push([base, head]);
      return paths;
    });
    return { errors, logs, exitCode: Number(currentExit()), asked };
  } finally {
    error.mockRestore();
    log.mockRestore();
    process.exitCode = previous ?? 0;
    await rm(dir, { recursive: true, force: true });
  }
}
const pull = (body: unknown) => ({ pull_request: { body, base: { sha: A }, head: { sha: B } } });

test("METRO-201 the entry diffs the PR range and fails a dataset change without a source", async () => {
  const missing = await runMain(pull("no source"), touched);
  expect(missing.asked).toEqual([[A, B]]);
  expect(missing.exitCode).toBe(1);
  expect(missing.errors.join()).toContain("Source:");
  expect((await runMain(pull(null), touched)).exitCode).toBe(1);
});

test("METRO-201 the entry passes with a source, or when the dataset is untouched", async () => {
  const cited = await runMain(pull("Source: https://example.test/fares"), touched);
  expect(cited).toMatchObject({ exitCode: 0, errors: [] });
  expect(cited.logs).toHaveLength(1);
  expect((await runMain(pull("none"), other)).exitCode).toBe(0);
});

test("METRO-201 the entry fails on a missing or malformed event payload", async () => {
  for (const event of [
    "not json",
    {},
    { pull_request: { base: { sha: A } } },
    { pull_request: { base: { sha: A }, head: { sha: "short" } } },
  ]) {
    const result = await runMain(event, touched);
    expect(result.exitCode).toBe(1);
    expect(result.errors).toHaveLength(1);
  }
  const absent = jest.spyOn(console, "error").mockImplementation(() => {});
  const previous = process.exitCode;
  try {
    process.exitCode = 0;
    dataSourceMain(undefined, () => touched);
    expect(process.exitCode).toBe(1);
    expect(absent).toHaveBeenCalledTimes(1);
  } finally {
    absent.mockRestore();
    process.exitCode = previous ?? 0;
  }
});
