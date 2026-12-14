import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy, settleImports } from "../test-support/lazy";
import { AppRoutes } from "./AppRoutes";
import { routes } from "./routes";
import type { RouteTable } from "./routes";

// Stands in for the Maps script: each call is one script request, because this fake keeps no cache of its own.
// The answer never comes, so the test sees only how often the app asks.
const libraries = vi.hoisted(() => ({
  loadLibraries: vi.fn<(apiKey: string) => Promise<never>>(() => new Promise<never>(() => {})),
  resetLibraries: vi.fn<() => void>(),
}));
vi.mock("./adapters/maps/libraries", () => libraries);

// Loads the lazy chunks the tests render, with a hook timeout sized for a cold graph (METRO-125, planning#206).
beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./features/nearby/Nearby"),
    () => import("./shell/map/MapLayer"),
    () => import("./adapters/maps"),
    () => import("./shell/SectionNav"),
  );
}, COLD_GRAPH_MS);
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "fake-key-for-tests");
  libraries.loadLibraries.mockClear();
});
afterEach(async () => {
  await settleImports();
  cleanup();
  vi.unstubAllEnvs();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function Other() {
  return <h1>Other screen</h1>;
}

const [nearby] = routes;
const table: RouteTable = [
  nearby,
  {
    path: "/other",
    title: "Other",
    accepts: (search) => search === "",
    load: () => Promise.resolve({ default: Other }),
  },
];

const goTo = async (path: string): Promise<void> => {
  await act(async () => {
    window.history.pushState(null, "", path);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
};

test("METRO-177 AC2 Nearby, another route and back again request the Maps script once", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  // A place query (no station matches it) is the first request for the Maps libraries.
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "Fictional Lane" } });
  await waitFor(() => expect(libraries.loadLibraries).toHaveBeenCalledTimes(1));

  await goTo("/other");
  await screen.findByRole("heading", { level: 1, name: "Other screen" });
  await goTo("/");
  await screen.findByRole("heading", { level: 1, name: "Nearest Metro station" });
  // Every dynamic import the return could start (the adapter chunk, a second loader) has settled, with the next
  // timer tick after it (Context7-verified, Vitest `vi.dynamicImportSettled`), so a late second request is counted.
  await act(async () => {
    await vi.dynamicImportSettled();
  });
  expect(libraries.loadLibraries).toHaveBeenCalledExactlyOnceWith("fake-key-for-tests");
});
