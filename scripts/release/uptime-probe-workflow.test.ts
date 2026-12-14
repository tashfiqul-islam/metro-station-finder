import { readFileSync } from "node:fs";

import { isRecord } from "../lib/guards";

const doc: unknown = Bun.YAML.parse(readFileSync(".github/workflows/uptime-probe.yml", "utf8"));
const jobs = isRecord(doc) && isRecord(doc["jobs"]) ? doc["jobs"] : {};
const probe = isRecord(jobs["probe"]) ? jobs["probe"] : {};

test("METRO-44 a scheduled run with no PRODUCTION_URL skips the job; a dispatch never does", () => {
  // Job level, not a step-level exit 0: a skipped job is shown as Skipped, sends no notification and is not counted.
  // The skip applies to the schedule only, so a dispatch with no URL reaches the script, which fails it.
  expect(probe["if"]).toBe("${{ github.event_name != 'schedule' || vars.PRODUCTION_URL != '' }}");
  expect(JSON.stringify(probe["steps"])).not.toMatch(/exit 0|continue-on-error/u);
});
