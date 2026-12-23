import { expect, test } from "vitest";

import { canonicalPage } from "./page-redirect";

test.each([
  ["/station/Farmgate", "", "/station/farmgate"],
  ["/station/FARMGATE/", "", "/station/farmgate"],
  ["/station/shahbag", "", "/station/shahbagh"],
  ["/station/bijoy-sarani", "", "/station/bijoy-sharani"],
  ["/station/Bijoy Sarani", "", "/station/bijoy-sharani"],
  ["/station/mirpur_11", "", "/station/mirpur-11"],
  ["/station/Motijhil", "", "/station/motijheel"],
  ["/station/shahbag", "?a=1", "/station/shahbagh?a=1"],
  ["/fare/farmgate/farmgate", "", "/fare?from=farmgate&to=farmgate"],
  ["/fare/farmgate/farmgate/", "?a=1&from=x", "/fare?a=1&from=farmgate&to=farmgate"],
])("planning#348 m5 m6 %s%s goes to %s", (path, search, target) => {
  expect(canonicalPage(path, search)).toBe(target);
});

test.each([
  "/station/farmgate",
  "/station/farmgate/",
  "/station/nowhere",
  "/station/farmgate/extra",
  "/fare/uttara-north/motijheel",
  "/fare/nowhere/nowhere",
  "/fare/farmgate",
  "/fare/a/b/c",
  "/api/station/farmgate",
])("planning#348 m5 m6 %s is canonical or names no station: no redirect", (path) => {
  expect(canonicalPage(path, "")).toBeNull();
});
