import { assertMapsKey, mapsKeyPlugin, MAPS_KEY_NAME, REQUIRE_MAPS_KEY_FLAG } from "./maps-key.ts";

/**
 * planning#173 AC2: a deploy build with a blank or missing Maps key fails. Only the preview and production
 * build steps set the flag; every other build (the Quality build, `bun run smoke`, local) keeps working
 * without a key. The tests use a fake key and check that no message repeats any value.
 */
const FAKE_KEY = "fake-key-for-tests";

test("a build that requires the key fails when it is missing, blank or not a string", () => {
  for (const env of [
    {},
    { [MAPS_KEY_NAME]: "" },
    { [MAPS_KEY_NAME]: "  \t" },
    { [MAPS_KEY_NAME]: 1 },
  ])
    expect(() => assertMapsKey(env)).toThrow(`${MAPS_KEY_NAME} is missing or blank`);
});

test("a build that requires the key passes with a key", () => {
  expect(() => assertMapsKey({ [MAPS_KEY_NAME]: FAKE_KEY })).not.toThrow();
});

test("the plugin fails the resolved production build config of a deploy build with no key", () => {
  const plugin = mapsKeyPlugin(true);
  expect(plugin.apply).toBe("build");
  expect(() =>
    plugin.configResolved({ env: { MODE: "production", [MAPS_KEY_NAME]: " " } }),
  ).toThrow("is missing or blank");
  expect(() => plugin.configResolved({ env: { MODE: "production" } })).toThrow(
    "is missing or blank",
  );
  expect(() =>
    plugin.configResolved({ env: { MODE: "production", [MAPS_KEY_NAME]: FAKE_KEY } }),
  ).not.toThrow();
});

test("the plugin never repeats a value in its error", () => {
  expect(() => mapsKeyPlugin(true).configResolved({ env: { [MAPS_KEY_NAME]: "   " } })).toThrow(
    new RegExp(`^${MAPS_KEY_NAME} is missing or blank[^"]*$`, "u"),
  );
});

test("a build that does not require the key (Quality, smoke, local) passes without one", () => {
  expect(() => mapsKeyPlugin(false).configResolved({ env: {} })).not.toThrow();
  expect(() => mapsKeyPlugin(false).configResolved({ env: { [MAPS_KEY_NAME]: "" } })).not.toThrow();
});

test("the flag is the one the workflows set", () => {
  expect(REQUIRE_MAPS_KEY_FLAG).toBe("METRO_REQUIRE_MAPS_KEY");
});
