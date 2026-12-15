/** The build-time name of the browser Maps key (ADR-0009); `apps/web/src/adapters/maps/config.ts` reads it. */
export const MAPS_KEY_NAME = "VITE_GOOGLE_MAPS_API_KEY";

/**
 * Set to `1` by the preview and production build steps only (planning#173). The Quality build, `bun run smoke`
 * and local builds have no key and must keep working, so a missing key fails a build only when this flag asks
 * for it; the deploy workflows set it next to the key.
 */
export const REQUIRE_MAPS_KEY_FLAG = "METRO_REQUIRE_MAPS_KEY";

/** Throws when the key is missing or blank. The message names the variable and never a value. */
export function assertMapsKey(env: Readonly<Record<string, unknown>>): void {
  const value = env[MAPS_KEY_NAME];
  if (typeof value !== "string" || value.trim() === "")
    throw new Error(
      `${MAPS_KEY_NAME} is missing or blank: a deployed build must carry the Maps key (docs/runbooks/deploy-runbook.md). Nothing was built.`,
    );
}

/**
 * Vite plugin: with `required`, a production build fails once the config is resolved (that is after Vite
 * merged the process environment and the root `.env`) unless the key is present. Build only; dev is untouched.
 */
export function mapsKeyPlugin(required: boolean) {
  return {
    name: "metro-maps-key",
    apply: "build" as const,
    configResolved(config: { readonly env: Readonly<Record<string, unknown>> }): void {
      if (required) assertMapsKey(config.env);
    },
  };
}
