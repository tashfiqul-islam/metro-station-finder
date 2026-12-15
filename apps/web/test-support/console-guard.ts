import { vi } from "vitest";

/**
 * Fails a web test that writes an undeclared `console.error` (planning#237). React reports an error an error
 * boundary caught through `console.error`, so without this a broken component inside `MapBoundary` or
 * `ErrorBoundary` left the test green and the error only in stderr. `vitest.setup.ts` installs it for every web
 * test file; `scripts/policy/console-guard.test.ts` keeps tests from replacing `console.error` themselves.
 *
 * A test that trips an error on purpose declares it with `allowConsoleError(expected)`: only matching calls pass,
 * and the test fails if none arrives.
 */
interface Expectation {
  readonly expected: RegExp | string;
  readonly calls: (readonly unknown[])[];
}

let expectations: Expectation[] = [];
let unexpected = 0;
let late = 0;

function text(args: readonly unknown[]): string {
  return args
    .map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}` : String(arg)))
    .join(" ");
}

function matches(expected: RegExp | string, message: string): boolean {
  // `search` ignores `lastIndex`, so a global or sticky pattern matches every call the same way.
  return typeof expected === "string"
    ? message.includes(expected)
    : message.search(expected) !== -1;
}

/**
 * Declares a `console.error` the running test expects. Calls that match `expected` (a substring or a pattern of
 * the call's text) are kept out of the output and collected in the returned list, for the test to assert on. The
 * test fails if no call matches by its end. The declaration lasts until the end of that test.
 */
export function allowConsoleError(expected: RegExp | string): readonly (readonly unknown[])[] {
  const expectation: Expectation = { expected, calls: [] };
  expectations.push(expectation);
  return expectation.calls;
}

/**
 * Throws if an undeclared `console.error` ran since the last check, or a declared one never arrived, then starts
 * the next test afresh. The messages stay fixed: the logged arguments can carry coordinates or URLs and are
 * already in stderr above.
 */
export function assertNoUnexpectedConsoleError(): void {
  const count = unexpected;
  const missing = expectations
    .filter(({ calls }) => calls.length === 0)
    .map(({ expected }) => String(expected));
  unexpected = 0;
  expectations = [];
  if (count > 0) {
    throw new Error(
      `${count} unexpected console.error call(s); fix the cause, or declare it with allowConsoleError(expected)`,
    );
  }
  if (missing.length > 0) {
    throw new Error(`expected console.error never arrived: ${missing.join(", ")}`);
  }
}

/** The `afterEach` check: lets pending microtasks and due timers run first, so a late error is charged to its test. */
export async function settleAndAssert(): Promise<void> {
  // shortcut: under fake timers left on by a test only microtasks run here; real timers are the norm after cleanup.
  if (vi.isFakeTimers()) await Promise.resolve();
  else await new Promise((resolve) => setTimeout(resolve, 0));
  assertNoUnexpectedConsoleError();
}

/** The `beforeEach` step: an error logged after the last check belongs to no test, so it is kept for `afterAll`. */
export function setLateAside(): void {
  late += unexpected;
  unexpected = 0;
}

/** The `afterAll` check: fails the file for an error logged between or after its tests. */
export function assertNoLateConsoleError(): void {
  const count = late + unexpected;
  late = 0;
  unexpected = 0;
  if (count > 0) {
    throw new Error(`${count} console.error call(s) after a test had ended; fix the cause`);
  }
}

/** Wraps `console.error` to sort each call; returns the function that restores the original. */
export function guardConsoleError(): () => void {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    const message = text(args);
    const expectation = expectations.find(({ expected }) => matches(expected, message));
    if (expectation) {
      expectation.calls.push(args);
      return;
    }
    unexpected += 1;
    original(...args);
  };
  return () => {
    console.error = original;
  };
}
