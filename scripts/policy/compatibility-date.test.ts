import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "../lib/guards";

// ADR-0002: the Worker's compatibility_date must not be newer than the oldest workerd that bun.lock installs.
// The runtime refuses to start on a date newer than its own build (compatibility_date 2026-11-02 crashed the
// plugin's workerd 2026-10-30), and bun.lock can hold several workerd copies (the Cloudflare Vite plugin nests
// its own wrangler and miniflare). workerd versions are 1.YYYYMMDD.N, so the build date is in the version.

const root = join(import.meta.dir, "../..");

function oldestWorkerdDate(): string {
  const lock = readFileSync(join(root, "bun.lock"), "utf8");
  const dates = [...lock.matchAll(/\["workerd@1\.(\d{4})(\d{2})(\d{2})\.\d+"/gu)].map(
    (match) => `${match[1]}-${match[2]}-${match[3]}`,
  );
  if (dates.length === 0) throw new Error("bun.lock holds no workerd entry");
  return dates.reduce((oldest, date) => (date < oldest ? date : oldest));
}

function compatibilityDate(): string {
  const config: unknown = Bun.JSONC.parse(
    readFileSync(join(root, "apps/api/wrangler.jsonc"), "utf8"),
  );
  const date: unknown = isRecord(config) ? config["compatibility_date"] : undefined;
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(date))
    throw new Error("wrangler.jsonc compatibility_date must be a YYYY-MM-DD string");
  return date;
}

test("METRO-182 the Worker compatibility_date is not newer than the oldest installed workerd", () => {
  expect(compatibilityDate() <= oldestWorkerdDate()).toBe(true);
});
