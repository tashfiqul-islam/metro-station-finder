import { readFileSync } from "node:fs";

const quality = readFileSync(".github/workflows/quality.yml", "utf8");
const cleanup = readFileSync(".github/workflows/preview-cleanup.yml", "utf8");

/** The text of one top-level job (from `  name:` to the next job or the end). */
function job(text: string, name: string): string {
  const match = new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z-]+:\\n|(?![\\s\\S]))`, "mu").exec(
    text,
  );
  if (match === null) throw new Error(`No job ${name}`);
  return match[1] ?? "";
}

test("METRO-13 the preview deploys the checked commit and exercises rollback", () => {
  const preview = job(quality, "preview");
  expect(preview).toContain("PREVIEW_SHA: ${{ github.sha }}");
  expect(preview).toContain('--var "PREVIEW_SHA:$PREVIEW_SHA"');
  expect(preview).toContain('smoke "$PREVIEW_URL" "$PREVIEW_SHA"');
  expect(preview).toContain("wrangler rollback");
});

test("METRO-13 closing a pull request deletes only that pull request's Worker", () => {
  expect(cleanup).toContain("types: [closed]");
  expect(cleanup).toContain("head.repo.full_name == github.repository");
  expect(cleanup).toContain('wrangler delete --name "$WORKER" --force');
  expect(cleanup).toContain("scripts/release/preview.ts name");
});

test("METRO-13 the production config stays closed and only the preview env opens workers.dev", () => {
  const config = readFileSync("apps/api/wrangler.jsonc", "utf8");
  expect(config).toMatch(
    /"workers_dev": false,\s*\n\s*"send_metrics": false,\s*\n\s*"preview_urls": false,/u,
  );
  expect(config).toMatch(/"preview": \{[\s\S]*"workers_dev": true/u);
});

test("METRO-13 the preview refuses to deploy for a pull request that is no longer open", () => {
  const preview = job(quality, "preview");
  expect(preview).toContain("pull-requests: read");
  expect(preview).toContain("no longer open");
  expect(preview.indexOf("no longer open")).toBeLessThan(preview.indexOf("wrangler deploy"));
});

test("METRO-13 cleanup treats a missing Worker as success and any other failure as failure", () => {
  expect(cleanup).toContain("10007");
  expect(cleanup).toContain("exit 1");
});

test("the api dry-run ignores CLOUDFLARE_ENV so a preview build prints no missing-environment warning", () => {
  // The Vite plugin already flattened the chosen environment into the built wrangler.json, which has no
  // `env` section; an inherited CLOUDFLARE_ENV=preview made Wrangler warn about a missing "preview" environment.
  const apiPackage = readFileSync("apps/api/package.json", "utf8");
  expect(apiPackage).toMatch(
    /"build": "wrangler deploy --dry-run --env= --config \.\.\/web\/dist\/metro_station_finder\/wrangler\.json/u,
  );
});
