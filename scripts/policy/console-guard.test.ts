import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

// planning#237: the web tests' console guard (`apps/web/test-support/console-guard.ts`) only sees `console.error`
// while it is the guard's wrapper. A test that spies on or replaces it would swallow errors unchecked, so an
// expected error is declared with `allowConsoleError(expected)` instead.

const WEB = resolve("apps/web/src");
const REPLACES_CONSOLE_ERROR = /spyOn\(\s*console\s*,\s*["'`]error["'`]|console\.error\s*=[^=]/u;

/** Web test files (relative to `apps/web/src`) that spy on or assign `console.error`. */
async function offenders(): Promise<string[]> {
  const files = await readdir(WEB, { recursive: true });
  const tests = files.filter((file) => /\.test\.tsx?$/u.test(file));
  const found: string[] = [];
  for (const file of tests) {
    if (REPLACES_CONSOLE_ERROR.test(await readFile(join(WEB, file), "utf8"))) found.push(file);
  }
  return found;
}

test("planning#237 no web test spies on or replaces console.error", async () => {
  expect(await offenders()).toEqual([]);
});

test("planning#237 the pattern catches a spy, a spy with a mock and an assignment, and nothing else", () => {
  expect(REPLACES_CONSOLE_ERROR.test(`vi.spyOn(console, "error")`)).toBe(true);
  expect(
    REPLACES_CONSOLE_ERROR.test(`vi.spyOn( console , 'error' ).mockImplementation(vi.fn())`),
  ).toBe(true);
  expect(REPLACES_CONSOLE_ERROR.test(`console.error = () => {}`)).toBe(true);
  expect(REPLACES_CONSOLE_ERROR.test(`expect(console.error === original).toBe(true)`)).toBe(false);
  expect(REPLACES_CONSOLE_ERROR.test(`vi.spyOn(console, "warn")`)).toBe(false);
  expect(REPLACES_CONSOLE_ERROR.test(`allowConsoleError("Render error")`)).toBe(false);
});
