import { expect, test } from "vitest";

import { canonicalPage } from "./page-redirect";

test.each([
  ["/station/Farmgate", "/station/farmgate"],
  ["/station/FARMGATE/", "/station/farmgate"],
  ["/station/shahbag", "/station/shahbagh"],
  ["/station/bijoy-sarani", "/station/bijoy-sharani"],
  ["/station/Bijoy Sarani", "/station/bijoy-sharani"],
  ["/station/mirpur_11", "/station/mirpur-11"],
  ["/fare/Farmgate/Motijheel", "/fare/farmgate/motijheel"],
  ["/fare/shahbag/agargaon/", "/fare/shahbagh/agargaon"],
  ["/fare/farmgate/farmgate", "/fare?from=farmgate&to=farmgate"],
  ["/fare/Farmgate/farmagate/", "/fare?from=farmgate&to=farmgate"],
])("planning#348 m5 m6 %s goes to %s", (path, target) => {
  expect(canonicalPage(path)).toBe(target);
});

test.each([
  "/station/farmgate",
  "/station/farmgate/",
  "/station/nowhere",
  "/station/farmgate/extra",
  "/fare/uttara-north/motijheel",
  "/fare/uttara-north/motijheel/",
  "/fare/nowhere/motijheel",
  "/fare/farmgate",
  "/fare/a/b/c",
  "/api/station/farmgate",
])("planning#348 m5 m6 %s is canonical or names no station: no redirect", (path) => {
  expect(canonicalPage(path)).toBeNull();
});
