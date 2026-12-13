import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// METRO-54: every ADR follows docs/adr/0000-template.md (MADR 4.0.0 vocabulary, see the template).
const directory = "docs/adr";
const statuses = ["Proposed", "Accepted", "Rejected", "Deprecated"] as const;
const sections = [
  "Context",
  "Decision",
  "Consequences",
  "Alternatives considered",
  "Confirmation",
] as const;
const placeholder = "Delete this paragraph";

const files = readdirSync(directory).filter((name) => /^\d{4}-.+\.md$/u.test(name));
const adrs = files.filter((name) => !name.startsWith("0000-"));
const numbers = new Set(adrs.map((name) => name.slice(0, 4)));

// Line-ending agnostic (the repository pins LF, but a CRLF checkout must not fail the check).
const normalize = (text: string): string => text.replaceAll("\r\n", "\n");
const read = (name: string): string => normalize(readFileSync(join(directory, name), "utf8"));

const statusLine = new RegExp(
  // The status word, then optionally a qualifier: " (...)", ". ..." or "; ..." (ADR-0008, 0012).
  `^- Status: (?:${statuses.join("|")}|Superseded by ADR-(\\d{4}))(?:[ .;(].*)?$`,
  "mu",
);

// Headings inside fenced code blocks are examples, not structure: blank them out.
function withoutFences(text: string): string {
  let fenced = false;
  return text
    .split("\n")
    .map((line) => {
      if (/^\s*(```|~~~)/u.test(line)) {
        fenced = !fenced;
        return "";
      }
      return fenced ? "" : line;
    })
    .join("\n");
}

function problems(name: string, text: string, known: ReadonlySet<string> = numbers): string[] {
  const found: string[] = [];
  const body = withoutFences(text);
  const lines = body.split("\n");
  if (lines[0]?.startsWith(`# ADR-${name.slice(0, 4)}: `) !== true) {
    found.push(`first line must be "# ADR-${name.slice(0, 4)}: <title>"`);
  }
  const header = lines.slice(1, 6).join("\n");
  const status = statusLine.exec(header);
  if (status === null) {
    found.push("header needs a '- Status:' bullet with a valid status");
  } else if (status[1] !== undefined && !known.has(status[1])) {
    found.push(`superseding ADR-${status[1]} does not exist`);
  }
  if (!/^- Date: \d{4}-\d{2}-\d{2}$/mu.test(header)) {
    found.push("header needs a '- Date: YYYY-MM-DD' bullet");
  }
  if (!/^- Ticket(?: and specification)?: \S/mu.test(header)) {
    found.push("header needs a '- Ticket and specification:' (or '- Ticket:') bullet");
  }
  let from = 0;
  for (const section of sections) {
    const at = body.indexOf(`\n## ${section}\n`, from);
    if (at === -1) {
      found.push(`missing or out-of-order section "## ${section}"`);
    } else {
      from = at + 1;
    }
  }
  if (text.includes(placeholder)) {
    found.push("template placeholder note was left in");
  }
  return found;
}

const sample = `# ADR-0001: Sample

- Status: Accepted
- Date: 2026-11-05
- Ticket and specification: METRO-1

## Context

c

## Decision

d

## Consequences

q

## Alternatives considered

a

## Confirmation

None (policy)
`;

test("METRO-54 the ADR directory holds unique numbered files", () => {
  expect(adrs.length).toBeGreaterThan(0);
  expect(numbers.size).toBe(adrs.length);
});

test("METRO-54 the template lists every status and every required section", () => {
  const template = read("0000-template.md");
  for (const status of [...statuses, "Superseded by ADR-NNNN"]) {
    expect(template).toContain(status);
  }
  for (const section of sections) {
    expect(template).toContain(`\n## ${section}\n`);
  }
});

for (const name of adrs) {
  test(`METRO-54 ${name} has the template header, a valid status and every required section`, () => {
    expect(problems(name, read(name))).toEqual([]);
  });
}

test("METRO-54 the checker accepts a well-formed ADR, CRLF and every status", () => {
  expect(problems("0001-x.md", sample)).toEqual([]);
  expect(problems("0001-x.md", normalize(sample.replaceAll("\n", "\r\n")))).toEqual([]);
  for (const status of [...statuses, "Accepted (plan only)", "Superseded by ADR-0002"]) {
    const text = sample.replace("- Status: Accepted", `- Status: ${status}`);
    expect(problems("0001-x.md", text, new Set(["0001", "0002"]))).toEqual([]);
  }
});

test("METRO-54 the checker rejects each kind of defect", () => {
  const cases: [string, string][] = [
    ["bad status", sample.replace("- Status: Accepted", "- Status: Maybe")],
    ["no bullet", sample.replace("- Status: Accepted", "Status: Accepted")],
    ["unknown superseder", sample.replace("Accepted", "Superseded by ADR-9999")],
    ["bad date", sample.replace("2026-11-05", "yesterday")],
    ["no ticket", sample.replace("- Ticket and specification: METRO-1\n", "")],
    ["wrong title number", sample.replace("# ADR-0001", "# ADR-0002")],
    ["missing section", sample.replace("## Confirmation", "## Checks")],
    [
      "out of order",
      sample.replace("## Decision\n\nd\n\n## Consequences", "## Consequences\n\nd\n\n## Decision"),
    ],
    ["placeholder left in", `${sample}\n${placeholder} in a real ADR.\n`],
  ];
  for (const [label, text] of cases) {
    expect({ label, count: problems("0001-x.md", text).length > 0 }).toEqual({
      label,
      count: true,
    });
  }
});

test("METRO-54 a heading inside a code fence does not count as a section", () => {
  const fenced = sample.replace(
    "## Confirmation\n\nNone (policy)\n",
    "```md\n## Confirmation\n```\n",
  );
  expect(problems("0001-x.md", fenced)).toEqual([
    'missing or out-of-order section "## Confirmation"',
  ]);
});

// METRO-178 (planning#178): the owner accepts an ADR by merging it, so a merged ADR must not still read
// "Proposed ... accepts by merging". Only ADRs that already exist on the base of the run are checked: a new ADR
// in an open pull request is Proposed until the owner merges it, and the pull request must stay mergeable.
// shortcut: a local run compares with the integration branch by name; change it when ADR-0008 retires the branch.
const integrationBase = "origin/feature/metro-rebuild";

// Hosted runs check out the merge commit of the pull request (or the pushed merge commit): its first parent is the base.
function baseOf(env: Readonly<Record<string, string | undefined>>): string {
  return env["GITHUB_ACTIONS"] === "true" ? "HEAD^1" : integrationBase;
}

function adrsOn(base: string): ReadonlySet<string> {
  const result = spawnSync("git", ["ls-tree", "--name-only", base, `${directory}/`], {
    encoding: "utf8",
    shell: false,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `cannot list ${directory} on ${base} (fetch it first): ${result.stderr.trim()}`,
    );
  }
  return new Set(result.stdout.split("\n").map((path) => path.slice(directory.length + 1)));
}

const acceptsByMerging = /^- Status: Proposed\b.*accepts by merging/mu;

/** Names of the ADRs in `texts` that are on the base and still say "Proposed ... accepts by merging". */
function stillProposed(
  texts: Readonly<Record<string, string>>,
  onBase: ReadonlySet<string>,
): string[] {
  return Object.entries(texts)
    .filter(
      ([name, text]) =>
        onBase.has(name) &&
        acceptsByMerging.test(withoutFences(normalize(text)).split("\n").slice(1, 6).join("\n")),
    )
    .map(([name]) => name);
}

test("METRO-178 no ADR already on the base branch is still Proposed and waiting for the owner to merge it", () => {
  const onBase = adrsOn(baseOf(process.env));
  const texts = Object.fromEntries(adrs.map((name) => [name, read(name)]));
  // On failure, set the status to Accepted with the merge date and PR number (git log on the base branch).
  expect(stillProposed(texts, onBase)).toEqual([]);
});

test("METRO-178 the check flags a merged Proposed ADR and spares a new one", () => {
  const proposed = sample.replace(
    "- Status: Accepted",
    "- Status: Proposed (gate-policy change; the owner accepts by merging)",
  );
  const texts = { "0001-x.md": proposed, "0002-y.md": proposed, "0003-z.md": sample };
  expect(stillProposed(texts, new Set(["0001-x.md", "0003-z.md"]))).toEqual(["0001-x.md"]);
  expect(stillProposed(texts, new Set())).toEqual([]);
  // A Proposed ADR that does not wait on the merge (no qualifier) is not this check's business.
  const plain = sample.replace("- Status: Accepted", "- Status: Proposed");
  expect(stillProposed({ "0001-x.md": plain }, new Set(["0001-x.md"]))).toEqual([]);
});

test("METRO-178 hosted runs compare with the first parent, local runs with the integration branch", () => {
  expect(baseOf({ GITHUB_ACTIONS: "true" })).toBe("HEAD^1");
  expect(baseOf({})).toBe(integrationBase);
});
