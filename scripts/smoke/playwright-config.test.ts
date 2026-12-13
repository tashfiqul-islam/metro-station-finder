import { isRecord } from "../lib/guards";

// METRO-182: Playwright's CI guide recommends the `github` reporter on GitHub Actions (failure annotations on
// the pull request). The HTML report stays in both modes because the workflows upload playwright-report/.

async function reporterWith(ci: string | undefined, tag: string): Promise<unknown> {
  const previous = process.env["CI"];
  if (ci === undefined) delete process.env["CI"];
  else process.env["CI"] = ci;
  try {
    // A query string makes each import evaluate the config again under the CI value set above.
    const module: unknown = await import(`../../playwright.config.ts?${tag}`);
    const config = isRecord(module) ? module["default"] : undefined;
    return isRecord(config) ? config["reporter"] : undefined;
  } finally {
    if (previous === undefined) delete process.env["CI"];
    else process.env["CI"] = previous;
  }
}

const HTML = ["html", { open: "never", outputFolder: "playwright-report" }];

test("METRO-182 on CI the reporters are github and the uploaded HTML report", async () => {
  expect(await reporterWith("true", "ci")).toEqual([["github"], HTML]);
});

test("METRO-182 locally the reporters are the list and the HTML report", async () => {
  expect(await reporterWith(undefined, "local")).toEqual([["list"], HTML]);
});
