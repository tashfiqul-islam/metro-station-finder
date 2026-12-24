import { parseErrorEnvelope } from "../packages/contracts/src/index.ts";
import { expect, test } from "./fixtures";

test.describe("API through the real runtime", () => {
  test("Every unknown /api route returns a schema-valid 404 envelope", async ({ request }) => {
    for (const path of ["/api/unknown", "/api/nearest"]) {
      const response = await request.get(path);
      expect(response.status(), path).toBe(404);
      expect(parseErrorEnvelope(await response.json()).error.code, path).toBe("not_found");
    }
  });

  test("A method other than GET on /assets/* returns a 405 envelope", async ({ request }) => {
    const response = await request.post("/assets/anything.js");
    expect(response.status()).toBe(405);
    expect(response.headers()["allow"]).toBe("GET, HEAD");
    expect(parseErrorEnvelope(await response.json()).error.code).toBe("method_not_allowed");
  });
});
