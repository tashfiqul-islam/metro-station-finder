function describe(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

/**
 * Passes when `promise` rejects and, when `message` is given, the rejection's text contains it. Used because Bun types
 * `expect(promise).rejects` as `void`, so awaiting it trips the linter.
 */
export async function expectRejection(promise: Promise<unknown>, message?: string): Promise<void> {
  const outcome = await promise.then(
    () => ({ rejected: false as const }),
    (reason: unknown) => ({ rejected: true as const, reason }),
  );
  if (!outcome.rejected) throw new Error("Expected the promise to reject, but it fulfilled");
  const seen = describe(outcome.reason);
  if (message !== undefined && !seen.includes(message))
    throw new Error(
      `Expected the rejection to contain ${JSON.stringify(message)}, got ${JSON.stringify(seen)}`,
    );
}
