import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

import { lintWorkflows, workflowsMain } from "./workflows";

const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";

function workflow(options: { uses?: string; run?: string; permissions?: string }): string {
  return `name: Fixture
on:
  pull_request:
${options.permissions ?? "permissions:\n  contents: read"}
concurrency:
  group: fixture-\${{ github.ref }}
jobs:
  fixture:
    name: Fixture job
    runs-on: ubuntu-latest
    steps:
      - name: Check out
        uses: ${options.uses ?? CHECKOUT}
        with:
          persist-credentials: false
      - name: Say ok
        run: ${options.run ?? "echo ok"}
`;
}

/** Lints `source` as the only workflow of a temporary directory, with `path` as PATH when given. */
async function lint(source: string, path?: string) {
  const directory = await mkdtemp(join(tmpdir(), "metro-workflows-"));
  try {
    await writeFile(join(directory, "fixture.yml"), source);
    return lintWorkflows(directory, path === undefined ? process.env : { PATH: path });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

test("FND-S4 accepts a pinned, least-privilege fixture", async () => {
  expect(await lint(workflow({}))).toEqual({ ok: true, output: "" });
}, 60000);

test("FND-S4 METRO-182 rejects an unpinned action, title injection, write-all and an unquoted shell variable", async () => {
  const result = await lint(
    workflow({
      uses: "actions/checkout@v4",
      run: 'echo "${{ github.event.pull_request.title }}" $FOO',
      permissions: "permissions: write-all",
    }),
  );
  expect(result.ok).toBe(false);
  for (const finding of ["unpinned-uses", "template-injection", "excessive-permissions", "SC2086"])
    expect(result.output).toContain(finding);
}, 60000);

test("METRO-92 the command prints the problem and sets a failing exit code for an empty directory", async () => {
  const directory = await mkdtemp(join(tmpdir(), "metro-workflows-main-"));
  const error = jest.spyOn(console, "error").mockImplementation(() => {});
  const previous = process.exitCode;
  process.exitCode = 0;
  try {
    workflowsMain([directory]);
    expect(process.exitCode).toBe(1);
    expect(String(error.mock.calls[0]?.[0])).toContain("No workflow files");
  } finally {
    error.mockRestore();
    process.exitCode = previous ?? 0;
    await rm(directory, { recursive: true, force: true });
  }
});

test("METRO-182 fails visibly when actionlint, or shellcheck alone, is not installed", async () => {
  const bin = await mkdtemp(join(tmpdir(), "metro-workflows-nopath-"));
  try {
    expect((await lint(workflow({}), bin)).output).toContain("actionlint is not installed");
    for (const tool of ["actionlint", "zizmor"]) {
      const found = Bun.which(tool);
      if (found === null) throw new Error(`${tool} is not on PATH`);
      await copyFile(found, join(bin, basename(found)));
    }
    const result = await lint(workflow({}), bin);
    expect(result.ok).toBe(false);
    expect(result.output).toContain("shellcheck is not installed");
  } finally {
    await rm(bin, { recursive: true, force: true });
  }
}, 60000);
