import { readFileSync } from "node:fs";
import { join } from "node:path";

import { isRecord } from "../lib/guards";

// METRO-43: the exact object documented in docs/agents/observability.md, in production and in every Wrangler
// environment (each is configured on its own); any added, removed or changed key fails.
test("METRO-43 production and preview observability are exactly the documented object", () => {
  const config: unknown = Bun.JSONC.parse(
    readFileSync(join(import.meta.dir, "../../apps/api/wrangler.jsonc"), "utf8"),
  );
  if (!isRecord(config) || !isRecord(config["env"])) throw new Error("wrangler.jsonc has no env");
  const blocks: Record<string, unknown> = {
    production: config["observability"],
    ...Object.fromEntries(
      Object.entries(config["env"]).map(([name, env]) => [
        name,
        isRecord(env) ? env["observability"] : env,
      ]),
    ),
  };
  const expected = {
    enabled: true,
    logs: { enabled: true, head_sampling_rate: 1, invocation_logs: false },
    redact_query_string: true,
    traces: { enabled: false },
  };
  expect(blocks).toEqual({ production: expected, preview: expected });
});
