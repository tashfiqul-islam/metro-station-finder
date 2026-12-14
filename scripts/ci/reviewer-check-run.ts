import { LookupError, type FetchJson } from "./reviewer-lookups.ts";

/**
 * Completes the `Reviewer record` check run (planning#211). The workflow creates it `in_progress` first, which
 * keeps the required check pending and the merge blocked; only a decided record completes it, here, with
 * `checks: write` on `github.token`. `summary` is fixed text from the evaluator, never body or response text.
 */
export interface CheckRef {
  readonly owner: string;
  readonly repo: string;
  readonly id: number;
}

const TIMEOUT_MS = 15_000;

export async function completeCheckRun(
  fetchJson: FetchJson,
  token: string,
  check: CheckRef,
  conclusion: "success" | "failure",
  summary: string,
): Promise<void> {
  const response = await fetchJson(
    `https://api.github.com/repos/${check.owner}/${check.repo}/check-runs/${check.id}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        status: "completed",
        conclusion,
        output: { title: "Reviewer record", summary },
      }),
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "metro-reviewer-record",
      },
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new LookupError(response.status);
}
