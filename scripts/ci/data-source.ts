import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";
import { gitChangedPaths } from "./changed-files.ts";

/**
 * METRO-201: a pull request that changes the station and fare dataset must cite where the data came from,
 * as a `Source:` line with an http(s) URL in its body (CLAUDE.md "Station and fare data changes cite their
 * source in the PR"). Runs as a step of the `Reviewer record` job, so it re-runs when the body is edited.
 * What it proves: the line exists. It cannot prove the URL supports the change; the reviewer does that.
 * The body is untrusted: it is parsed as data only and never echoed. It is read from the event payload file,
 * not from an environment variable, so its size cannot break the step.
 */
export const DATASET = "packages/core/src/stations/dataset.ts";

// Up to three leading spaces (four is an indented code block), then quote marks, a list marker and bold are allowed.
const SOURCE_LINE =
  /^ {0,3}(?:>[ \t]?)*(?:[-*+][ \t]+)?(?:\*\*Source(?::\*\*|\*\*:)|Source:)[ \t]*<?(https?:\/\/[^\s<>]+)/iu;
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const SHA = /^[0-9a-f]{40}$/u;

/** Removes HTML comments (GitHub hides them); an unterminated comment hides the rest, as it renders. */
function stripComments(text: string): string {
  let result = "";
  let position = 0;
  for (;;) {
    const start = text.indexOf("<!--", position);
    if (start === -1) return result + text.slice(position);
    result += text.slice(position, start);
    const end = text.indexOf("-->", start + 4);
    if (end === -1) return result;
    position = end + 3;
  }
}

/** Body lines outside HTML comments and fenced code, which GitHub does not show as prose. */
function visibleLines(body: string): string[] {
  const lines: string[] = [];
  let fence = "";
  for (const line of stripComments(body).split(/\r?\n/u)) {
    const marker = FENCE.exec(line)?.[1] ?? "";
    if (fence === "") {
      if (marker === "") lines.push(line);
      fence = marker;
    } else if (marker !== "" && marker[0] === fence[0] && marker.length >= fence.length) {
      fence = "";
    }
  }
  return lines;
}

function hasHttpUrl(text: string): boolean {
  const match = SOURCE_LINE.exec(text)?.[1];
  if (match === undefined) return false;
  try {
    return new URL(match).hostname !== "";
  } catch {
    return false;
  }
}

export function dataSourceDecision(
  body: string | null | undefined,
  changedPaths: readonly string[],
): { readonly ok: boolean; readonly reason: string } {
  if (!changedPaths.includes(DATASET))
    return { ok: true, reason: "No dataset change; no source needed." };
  if (visibleLines(body ?? "").some(hasHttpUrl))
    return { ok: true, reason: "Dataset change cites a Source: URL." };
  return {
    ok: false,
    reason: `${DATASET} changed: add a line "Source: <http(s) URL>" to the pull request body.`,
  };
}

/** Process entry: reads the pull request event payload GitHub Actions provides at `eventPath`. */
export function dataSourceMain(
  eventPath: string | undefined,
  changedPaths: (base: string, head: string) => string[] = gitChangedPaths,
): void {
  try {
    const event: unknown = JSON.parse(readFileSync(eventPath ?? "", "utf8"));
    const pull = isRecord(event) ? event["pull_request"] : undefined;
    if (!isRecord(pull)) throw new Error("the event payload has no pull_request");
    const base = isRecord(pull["base"]) ? pull["base"]["sha"] : undefined;
    const head = isRecord(pull["head"]) ? pull["head"]["sha"] : undefined;
    if (typeof base !== "string" || typeof head !== "string" || !SHA.test(base) || !SHA.test(head))
      throw new Error("the event payload needs full base and head commit ids");
    const body = pull["body"];
    const decision = dataSourceDecision(
      typeof body === "string" ? body : undefined,
      changedPaths(base, head),
    );
    if (decision.ok) console.log(decision.reason);
    else {
      console.error(decision.reason);
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (import.meta.main) dataSourceMain(process.env["GITHUB_EVENT_PATH"]);
