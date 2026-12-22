import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards.ts";
import { gitChangedPaths } from "./changed-files.ts";

/**
 * METRO-201: a pull request that changes the dataset must cite a `Source: <http(s) URL>` line in its body. It proves
 * the line exists, not that the URL supports the change (the reviewer checks that). The untrusted body is read from
 * the event payload file (no size limit, unlike an environment variable), parsed as data and never echoed.
 */
export const DATASET = "packages/core/src/stations/dataset.ts";

// Up to three leading spaces (four is an indented code block), then quote marks, a list marker and bold are allowed.
const SOURCE_LINE =
  /^ {0,3}(?:>[ \t]?)*(?:[-*+][ \t]+)?(?:\*\*Source(?::\*\*|\*\*:)|Source:)[ \t]*<?(https?:\/\/[^\s<>]+)/iu;
const FENCE = /^ {0,3}(`{3,}|~{3,})/u;
const SHA = /^[0-9a-f]{40}$/u;

/** Body lines outside HTML comments (an unterminated one hides the rest) and fenced code, as GitHub renders them. */
function visibleLines(body: string): string[] {
  const lines: string[] = [];
  let fence = "";
  for (const line of body.replaceAll(/<!--[\s\S]*?(?:-->|$)/gu, "").split(/\r?\n/u)) {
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
