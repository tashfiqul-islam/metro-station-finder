import { isKnownStationId } from "@metro/core";
import type { StationId } from "@metro/core";
import { act, cleanup } from "@testing-library/react";
import { afterAll, afterEach, beforeAll } from "vitest";

import { navigate } from "../src/navigation";
import { COLD_GRAPH_MS, preloadLazy, settleImports } from "./lazy";

/** What a test file adds around the shared teardown: before the imports settle, and after the cleanup. */
interface Teardown {
  readonly beforeSettle?: () => void;
  readonly afterCleanup?: () => void;
}

/**
 * The setup every `AppRoutes*.test.tsx` file shares (planning#341): the act environment, the lazy chunks its tests
 * render loaded in `beforeAll` with a hook timeout sized for a cold graph (METRO-125, planning#206), and every
 * import a test started settled inside act before the cleanup (planning#237). Call it once, at the top of the file.
 */
export function setupAppRoutes(
  loads: readonly (() => Promise<unknown>)[] = [],
  { beforeSettle, afterCleanup }: Teardown = {},
): void {
  beforeAll(async () => {
    Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
    await preloadLazy(...loads);
  }, COLD_GRAPH_MS);
  afterEach(async () => {
    beforeSettle?.();
    await settleImports();
    cleanup();
    afterCleanup?.();
  });
  afterAll(() => {
    Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  });
}

/** Back and Forward: the browser changes the URL (a new entry, or the one it lands on), then fires `popstate`. */
export async function popTo(path: string, entry: "push" | "replace" = "push"): Promise<void> {
  await act(async () => {
    if (entry === "push") window.history.pushState(null, "", path);
    else window.history.replaceState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

/** The app's own navigation, as a link or a tab makes it. */
export async function go(to: string): Promise<void> {
  await act(async () => {
    navigate(to);
  });
}

/** The shell map's description: it names the highlighted stations and the trip of the shown route. */
export const mapDesc = (): string =>
  document.querySelector(".line-map svg desc")?.textContent ?? "";

export const url = (): string => window.location.pathname + window.location.search;

/** A known station id, typed; throws on a typo, so a fixture never names a station the line lacks. */
export function knownStation(raw: string): StationId {
  if (!isKnownStationId(raw)) throw new Error(`not a station id: ${raw}`);
  return raw;
}

/** The accessible name of the contained region a chunk that cannot load leaves (METRO-112). */
export const RELOAD_REGION =
  "This part of the page could not be loaded. Reload the page to try again.";
