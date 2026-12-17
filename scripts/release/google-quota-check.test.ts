import { readFileSync } from "node:fs";

import {
  CAPS_FILE,
  type Caps,
  commandRun,
  type GcloudRun,
  parseCaps,
  quotaCheck,
  quotaProblems,
} from "./google-quota-check.ts";

const INT64_MAX = "9223372036854775807";
const caps: Caps = parseCaps(readFileSync(CAPS_FILE, "utf8"));

/** One live `gcloud quotas info list` entry in the shape gcloud prints (read 2026-12-17). */
function entry(quotaId: string, value: number | string | undefined): Record<string, unknown> {
  const details = value === undefined ? {} : { value: String(value) };
  return { quotaId, dimensionsInfos: [{ applicableLocations: ["global"], details }] };
}

/** The live answer for a service when every cap is exactly as expected, plus an unrelated per-minute quota. */
function liveAt(expected: Readonly<Record<string, number>>): Record<string, unknown>[] {
  return [
    ...Object.entries(expected).map(([id, cap]) => entry(id, cap === 0 ? undefined : cap)),
    entry("SomethingPerMinutePerProject", 3000),
  ];
}

test("planning#299 the expected caps file holds the ADR-0039 caps", () => {
  expect(caps.project).toBe("metro-station-finder-513617");
  expect(caps.services["maps-backend.googleapis.com"]?.["BillableDefaultPerDayPerProject"]).toBe(
    161,
  );
  expect(caps.services["places.googleapis.com"]).toMatchObject({
    AutocompletePlacesRequestPerDayPerProject: 322,
    GetPlaceRequestPerDayPerProject: 32,
  });
  expect(caps.services["routes.googleapis.com"]).toEqual({
    ComputeRoutesRequestsPerDay: 32,
    ComputeRouteMatrixCellsPerDay: 32,
  });
});

test("planning#299 live caps equal to the expected ones pass, and an omitted value reads as 0", () => {
  for (const [service, expected] of Object.entries(caps.services))
    expect(quotaProblems(service, expected, liveAt(expected)), service).toEqual([]);
});

test("planning#299 raising any one cap by 1 fails that cap and only that cap", () => {
  for (const [service, expected] of Object.entries(caps.services))
    for (const [id, cap] of Object.entries(expected)) {
      const live = liveAt(expected).map((item) =>
        item["quotaId"] === id ? entry(id, cap + 1) : item,
      );
      expect(quotaProblems(service, expected, live), `${service} ${id}`).toEqual([
        `${service} ${id}: live cap ${cap + 1} is above the expected ${cap}`,
      ]);
    }
});

test("planning#299 a cap below the expected one passes", () => {
  expect(quotaProblems("s", { A: 32 }, [entry("A", 5)])).toEqual([]);
});

test("planning#299 an unlimited cap fails", () => {
  expect(quotaProblems("s", { A: 32 }, [entry("A", INT64_MAX)])).toEqual([
    `s A: live cap ${INT64_MAX} is above the expected 32`,
  ]);
});

/** One live entry whose value gcloud printed as a JSON number, not a string. */
const numeric = (value: number) => [{ quotaId: "A", dimensionsInfos: [{ details: { value } }] }];

test("planning#304 a value printed as a JSON number reads like the same value as a string", () => {
  expect(quotaProblems("s", { A: 32 }, numeric(32))).toEqual([]);
  expect(quotaProblems("s", { A: 32 }, numeric(33))).toEqual([
    "s A: live cap 33 is above the expected 32",
  ]);
  for (const value of [-1, 1.5, Number.NaN])
    expect(quotaProblems("s", { A: 32 }, numeric(value)), String(value)).toEqual([
      "s A: a dimension's value is not a whole number",
    ]);
});

test("planning#299 a missing metric, a missing dimension and an unreadable value each fail", () => {
  expect(quotaProblems("s", { A: 1, B: 1 }, [entry("A", 1)])).toEqual([
    "s B: missing from the live quotas",
  ]);
  expect(quotaProblems("s", { A: 1 }, [{ quotaId: "A", dimensionsInfos: [] }])).toEqual([
    "s A: has no dimensions",
  ]);
  expect(quotaProblems("s", { A: 1 }, [{ quotaId: "A" }])).toEqual(["s A: has no dimensions"]);
  expect(quotaProblems("s", { A: 1 }, [{ quotaId: "A", dimensionsInfos: [{}] }])).toEqual([
    "s A: a dimension has no details",
  ]);
  for (const value of ["-1", "1.5", "", "ten"])
    expect(quotaProblems("s", { A: 1 }, [entry("A", value)]), value).toEqual([
      "s A: a dimension's value is not a whole number",
    ]);
  expect(quotaProblems("s", { A: 1 }, { quotaId: "A" })).toEqual([
    "s: the live answer is not a list",
  ]);
});

test("planning#299 a caps file with a bad shape is rejected", () => {
  for (const text of [
    "[]",
    '{"project":"","services":{"s":{"A":1}}}',
    '{"project":"p","services":{}}',
    '{"project":"p","services":{"s":{}}}',
    '{"project":"p","services":{"s":{"A":-1}}}',
    '{"project":"p","services":{"s":{"A":1.5}}}',
    '{"project":"p","services":{"s":{"A":"1"}}}',
    '{"project":"p","services":{"s":[]}}',
  ])
    expect(() => parseCaps(text), text).toThrow("google-quota-caps.json");
});

/** A gcloud stand-in that answers each service from `answers` and records the arguments. */
function fakeGcloud(answers: Readonly<Record<string, { status: number; stdout: string }>>) {
  const calls: string[][] = [];
  const run: GcloudRun = (args) => {
    calls.push([...args]);
    const service = args.find((arg) => arg.startsWith("--service="))?.slice("--service=".length);
    return answers[service ?? ""] ?? { status: 1, stdout: "" };
  };
  return { run, calls };
}

const allAt = (change: (service: string) => unknown[] = () => []) =>
  Object.fromEntries(
    Object.entries(caps.services).map(([service, expected]) => [
      service,
      { status: 0, stdout: JSON.stringify([...liveAt(expected), ...change(service)]) },
    ]),
  );

test("planning#299 the check lists each service's quotas with gcloud and passes on the current caps", () => {
  const { run, calls } = fakeGcloud(allAt());
  const lines: string[] = [];
  expect(quotaCheck(caps, run, (line) => lines.push(line))).toBe(true);
  expect(calls).toEqual(
    Object.keys(caps.services).map((service) => [
      "quotas",
      "info",
      "list",
      `--service=${service}`,
      "--project=metro-station-finder-513617",
      "--format=json(quotaId,dimensionsInfos)",
    ]),
  );
  expect(lines.at(-1)).toBe("All 15 Google daily caps are at or below their expected values.");
});

test("planning#299 the check fails on a raised cap, a gcloud failure or output that is not JSON", () => {
  const raised = allAt((service) =>
    service === "routes.googleapis.com" ? [entry("ComputeRoutesRequestsPerDay", 33)] : [],
  );
  // The raised entry comes after the expected one; every entry for a quota id is checked.
  const lines: string[] = [];
  expect(quotaCheck(caps, fakeGcloud(raised).run, (line) => lines.push(line))).toBe(false);
  expect(lines).toContain(
    "routes.googleapis.com ComputeRoutesRequestsPerDay: live cap 33 is above the expected 32",
  );

  const failed = { ...allAt(), "places.googleapis.com": { status: 2, stdout: "" } };
  const failedLines: string[] = [];
  expect(quotaCheck(caps, fakeGcloud(failed).run, (line) => failedLines.push(line))).toBe(false);
  expect(failedLines).toContain(
    "places.googleapis.com: gcloud quotas info list failed with exit status 2",
  );

  const garbled = { ...allAt(), "routes.googleapis.com": { status: 0, stdout: "not json" } };
  const garbledLines: string[] = [];
  expect(quotaCheck(caps, fakeGcloud(garbled).run, (line) => garbledLines.push(line))).toBe(false);
  expect(garbledLines).toContain("routes.googleapis.com: gcloud printed no JSON");
});

test("planning#299 the command runner returns the exit status and stdout, and throws when the command cannot start", () => {
  const run = commandRun(process.execPath);
  expect(run(["-e", "process.stdout.write('[]')"])).toEqual({ status: 0, stdout: "[]" });
  expect(run(["-e", "process.exit(3)"]).status).toBe(3);
  expect(() => commandRun("metro-no-such-command-299")([])).toThrow("metro-no-such-command-299");
});
