import { expect, test } from "./fixtures";
import { installMapsStub } from "./maps-stub";

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

// METRO-161 throwaway repro (do not merge): focus a sheet handle button, then let the fixture's axe teardown run.
test("metro161 focus Make panel larger then axe teardown", async ({ page }) => {
  await installMapsStub(page);
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: "Nearest Metro station" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Make panel larger" }).focus();
  await expect(page.getByRole("button", { name: "Make panel larger" })).toBeFocused();
});
