import { readFileSync } from "node:fs";

import { workflowJob } from "../lib/test-support";

const cleanup = readFileSync(".github/workflows/preview-cleanup.yml", "utf8");
/** The preview job as text, its steps in order. */
const preview = JSON.stringify(workflowJob("quality.yml", "preview").job);

test("the preview deploys the checked commit and exercises rollback", () => {
  expect(preview).toContain('"PREVIEW_SHA":"${{ github.sha }}"');
  expect(preview).toContain(String.raw`--var \"PREVIEW_SHA:$PREVIEW_SHA\"`);
  expect(preview).toContain(String.raw`smoke \"$PREVIEW_URL\" \"$PREVIEW_SHA\"`);
  expect(preview).toContain("wrangler rollback");
});

test("closing a pull request deletes only that pull request's Worker", () => {
  expect(cleanup).toContain("types: [closed]");
  expect(cleanup).toContain("head.repo.full_name == github.repository");
  expect(cleanup).toContain('wrangler delete --name "$WORKER" --force');
  expect(cleanup).toContain("scripts/release/preview.ts name");
});

test("the production config stays closed and only the preview env opens workers.dev", () => {
  const config = readFileSync("apps/api/wrangler.jsonc", "utf8");
  expect(config).toMatch(
    /"workers_dev": false,\s*\n\s*"send_metrics": false,\s*\n\s*"preview_urls": false,/u,
  );
  expect(config).toMatch(/"preview": \{[\s\S]*"workers_dev": true/u);
});

test("the preview refuses to deploy for a pull request that is no longer open", () => {
  expect(preview).toContain('"pull-requests":"read"');
  expect(preview).toContain("no longer open");
  expect(preview.indexOf("no longer open")).toBeLessThan(preview.indexOf("wrangler deploy"));
});

test("cleanup treats a missing Worker as success and any other failure as failure", () => {
  expect(cleanup).toContain("10007");
  expect(cleanup).toContain("exit 1");
});

test("the api dry-run ignores CLOUDFLARE_ENV so a preview build prints no missing-environment warning", () => {
  // The Vite plugin already flattened the chosen environment into the built wrangler.json, which has no `env` section.
  const apiPackage = readFileSync("apps/api/package.json", "utf8");
  expect(apiPackage).toMatch(
    /"build": "wrangler deploy --dry-run --env= --config \.\.\/web\/dist\/metro_station_finder\/wrangler\.json/u,
  );
});
