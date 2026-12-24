import { assertMapsKey, mapsKeyPlugin, MAPS_KEY_NAME, REQUIRE_MAPS_KEY_FLAG } from "./maps-key.ts";

const FAKE_KEY = "fake-key-for-tests";

test("a build that requires the key fails when it is missing, blank or not a string, and never repeats a value", () => {
  for (const env of [
    {},
    { [MAPS_KEY_NAME]: "" },
    { [MAPS_KEY_NAME]: "  \t" },
    { [MAPS_KEY_NAME]: 1 },
  ])
    expect(() => assertMapsKey(env)).toThrow(
      new RegExp(`^${MAPS_KEY_NAME} is missing or blank[^"\\t]*$`, "u"),
    );
  expect(() => assertMapsKey({ [MAPS_KEY_NAME]: FAKE_KEY })).not.toThrow();
});

test("the plugin checks the resolved build config only when the deploy flag asks for it", () => {
  const required = mapsKeyPlugin(true);
  expect(required.apply).toBe("build");
  expect(() =>
    required.configResolved({ env: { MODE: "production", [MAPS_KEY_NAME]: " " } }),
  ).toThrow("is missing or blank");
  expect(() => required.configResolved({ env: { MODE: "production" } })).toThrow(
    "is missing or blank",
  );
  expect(() =>
    required.configResolved({ env: { MODE: "production", [MAPS_KEY_NAME]: FAKE_KEY } }),
  ).not.toThrow();
  // Builds that do not deploy have no key.
  expect(() => mapsKeyPlugin(false).configResolved({ env: { [MAPS_KEY_NAME]: "" } })).not.toThrow();
  // The flag is the one the workflows set.
  expect(REQUIRE_MAPS_KEY_FLAG).toBe("METRO_REQUIRE_MAPS_KEY");
});
