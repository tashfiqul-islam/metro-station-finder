import { readFileSync } from "node:fs";
import { join } from "node:path";

import { baselineDataset } from "../../packages/core/src/stations/dataset.ts";
import { isRecord } from "../lib/guards";

// The assets serve a station's own page with no Worker request; the Worker redirects every other spelling of it and each
// same-station fare pair. The lists must follow the dataset.
test("run_worker_first excepts each station's own page and sends each same-station pair to the Worker", () => {
  const config: unknown = Bun.JSONC.parse(
    readFileSync(join(import.meta.dir, "../../apps/api/wrangler.jsonc"), "utf8"),
  );
  if (!isRecord(config) || !isRecord(config["assets"]))
    throw new Error("wrangler.jsonc has no assets");
  const routes = config["assets"]["run_worker_first"];
  if (!Array.isArray(routes)) throw new Error("run_worker_first is not a list");
  const ids = baselineDataset.stations.map(({ id }) => id);
  expect(routes).toContain("/station/*");
  expect(routes.filter((route) => String(route).startsWith("!/station/"))).toEqual(
    ids.map((id) => `!/station/${id}`),
  );
  expect(routes.filter((route) => /^\/fare\/[a-z0-9-]+\/[a-z0-9-]+$/u.test(String(route)))).toEqual(
    ids.map((id) => `/fare/${id}/${id}`),
  );
});
