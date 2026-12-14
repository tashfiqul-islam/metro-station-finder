import { completeCheckRun } from "./reviewer-check-run";
import { LookupError, type FetchJson } from "./reviewer-lookups";

interface Seen {
  url: string;
  method?: string;
  body?: string;
  headers: Record<string, string>;
  redirect: string;
}

function fake(status: number): { fetchJson: FetchJson; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchJson: FetchJson = (url, init) => {
    seen.push({ url, ...init });
    return Promise.resolve({ ok: status < 300, status, text: () => Promise.resolve("{}") });
  };
  return { fetchJson, seen };
}
const check = { owner: "o", repo: "r", id: 777 };

test("planning#211 completing a check run sends one PATCH with the conclusion and the fixed summary", async () => {
  const { fetchJson, seen } = fake(200);
  await completeCheckRun(fetchJson, "tok", check, "failure", "The record is stale.");
  expect(seen).toHaveLength(1);
  expect(seen[0]?.url).toBe("https://api.github.com/repos/o/r/check-runs/777");
  expect(seen[0]?.method).toBe("PATCH");
  expect(seen[0]?.redirect).toBe("error");
  expect(seen[0]?.headers["Authorization"]).toBe("Bearer tok");
  expect(JSON.parse(seen[0]?.body ?? "")).toEqual({
    status: "completed",
    conclusion: "failure",
    output: { title: "Reviewer record", summary: "The record is stale." },
  });
});

test("planning#211 a refused completion throws a LookupError with the status only", async () => {
  const { fetchJson } = fake(403);
  const error = await completeCheckRun(fetchJson, "tok-secret", check, "success", "ok").catch(
    (caught: unknown) => caught,
  );
  if (!(error instanceof LookupError)) throw new Error("expected a LookupError");
  expect(error.status).toBe(403);
  expect(error.message).not.toContain("tok-secret");
});
