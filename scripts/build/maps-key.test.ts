import { assertMapsKey, mapsKeyPlugin, MAPS_KEY_NAME, REQUIRE_MAPS_KEY_FLAG } from "./maps-key.ts";

/**
 * planning#173 AC2: a deploy build with a blank or missing Maps key fails. Only the preview and production
 * build steps set the flag; every other build (the Quality build, `bun run smoke`, local) keeps working
 * without a key. The tests use a fake key and check that no message repeats any value.
 */
const FAKE_KEY = "fake-key-for-tests";

test("planning#173 a build that requires the key fails when it is missing, blank or not a string, and never repeats a value", () => {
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

test("planning#173 the plugin checks the resolved build config only when the deploy flag asks for it", () => {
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
  // A build that does not require the key (Quality, smoke, local) passes without one.
  expect(() => mapsKeyPlugin(false).configResolved({ env: { [MAPS_KEY_NAME]: "" } })).not.toThrow();
  // The flag is the one the workflows set.
  expect(REQUIRE_MAPS_KEY_FLAG).toBe("METRO_REQUIRE_MAPS_KEY");
});
