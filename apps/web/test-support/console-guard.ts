/**
 * Fails a web test that writes an undeclared `console.error` (planning#237). React reports an error an error
 * boundary caught through `console.error`, so without this a broken component inside `MapBoundary` or
 * `ErrorBoundary` left the test green and the error only in stderr. `vitest.setup.ts` installs it for every web
 * test file.
 *
 * A test that trips an error on purpose declares it: either `allowConsoleError()` or its own
 * `vi.spyOn(console, "error").mockImplementation(...)`, which takes over the output and asserts on it.
 */
let unexpected = 0;
let allowed = false;

/** Declares that the running test expects `console.error`. It lasts until the end of that test. */
export function allowConsoleError(): void {
  allowed = true;
}

/** Throws if an undeclared `console.error` ran since the last check, then starts the next test afresh. */
export function assertNoUnexpectedConsoleError(): void {
  const count = unexpected;
  unexpected = 0;
  allowed = false;
  // The message stays fixed: the logged arguments can carry coordinates or URLs and are already in stderr above.
  if (count > 0) {
    throw new Error(
      `${count} unexpected console.error call(s); fix the cause, or declare it with allowConsoleError()`,
    );
  }
}

/** Wraps `console.error` to count undeclared calls; returns the function that restores the original. */
export function guardConsoleError(): () => void {
  const original = console.error;
  console.error = (...args: unknown[]) => {
    if (!allowed) unexpected += 1;
    original(...args);
  };
  return () => {
    console.error = original;
  };
}
