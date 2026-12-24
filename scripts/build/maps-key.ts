/** The build-time name of the browser Maps key; `apps/web/src/adapters/maps/config.ts` reads it. */
export const MAPS_KEY_NAME = "VITE_GOOGLE_MAPS_API_KEY";

/** Set to `1` by the deploy builds only: every other build has no key and must keep working. */
export const REQUIRE_MAPS_KEY_FLAG = "METRO_REQUIRE_MAPS_KEY";

/** Throws when the key is missing or blank. The message names the variable and never a value. */
export function assertMapsKey(env: Readonly<Record<string, unknown>>): void {
  const value = env[MAPS_KEY_NAME];
  if (typeof value !== "string" || value.trim() === "")
    throw new Error(
      `${MAPS_KEY_NAME} is missing or blank: a deployed build must carry the Maps key (docs/runbooks/deploy-runbook.md). Nothing was built.`,
    );
}

/** Vite plugin: with `required`, a production build fails unless the key is present. */
export function mapsKeyPlugin(required: boolean) {
  return {
    name: "metro-maps-key",
    apply: "build" as const,
    configResolved(config: { readonly env: Readonly<Record<string, unknown>> }): void {
      if (required) assertMapsKey(config.env);
    },
  };
}
