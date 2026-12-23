import { baselineDataset } from "@metro/core";
import { act } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { COLD_GRAPH_MS, preloadLazy } from "../test-support/lazy";

let mounted: HTMLElement | undefined;

beforeAll(async () => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await preloadLazy(
    () => import("./features/nearby/Nearby"),
    () => import("./features/settings/SettingsScreen"),
    () => import("./features/station/StationScreen"),
    () => import("./shell/map/MapLayer"),
    () => import("./shell/SectionNav"),
    () => import("./shell/OfflineChip"),
    () => import("./shell/palette/PaletteLauncher"),
    () => import("./shell/palette/PaletteTrigger"),
  );
}, COLD_GRAPH_MS);
afterEach(() => {
  mounted?.remove();
  window.history.replaceState(null, "", "/");
  document.documentElement.removeAttribute("data-theme");
  localStorage.clear();
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("planning#244 the prerender draws the home screen with no Suspense boundary and lists every other route", async () => {
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html, title, paths } = await prerender();
  expect(title).toBe("Nearest Metro station · Metro Station Finder");
  const page = document.createElement("div");
  page.innerHTML = html;
  expect(page.querySelector("main h1")?.textContent).toBe("Nearest Metro station");
  expect(page.querySelector("p.consent")).not.toBeNull();
  // The lazy shell parts mount after hydration, so none is in the markup, and nothing waits on a chunk.
  expect(html).not.toContain("<!--$");
  expect(page.querySelector("nav, .offline-chip, .search-trigger, .line-map")).toBeNull();
  // Until hydration the theme button names System and draws all three icons; CSS shows the applied one.
  const theme = page.querySelector(".theme-btn");
  expect(theme?.getAttribute("aria-label")).toBe("Theme: System. Switch to Light");
  expect(theme?.querySelectorAll("svg")).toHaveLength(3);
  // The screen is busy until React has adopted it: its controls do not respond before then.
  expect(page.querySelector(".screen")?.getAttribute("aria-busy")).toBe("true");
  // planning#305: then every station's own page. planning#306: then every ordered pair's fare page, 16 x 15.
  const { stations } = baselineDataset;
  expect(paths).toEqual([
    "/fare",
    "/line",
    "/settings",
    "/station",
    "/terms",
    ...stations.map(({ id }) => `/station/${id}`),
    ...stations.flatMap((from) =>
      stations.filter((to) => to !== from).map((to) => `/fare/${from.id}/${to.id}`),
    ),
  ]);
  expect(paths.filter((path) => path.startsWith("/fare/"))).toHaveLength(240);
});

test("planning#244 main.tsx hydrates the prerendered markup without a mismatch: the painted nodes stay, a saved theme and the lazy parts follow", async () => {
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html } = await prerender();
  // A rider with a saved Dark theme: the boot script has set it before paint, and the prerender cannot know it.
  localStorage.setItem("msf:v1:theme", "dark");
  document.documentElement.setAttribute("data-theme", "dark");
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/";
  root.innerHTML = html;
  document.body.append(root);
  const heading = root.querySelector("main h1");
  const consent = root.querySelector("p.consent");
  // The same module graph as the prerender: its table and first screen are in, as they are when main.tsx hydrates.
  await act(async () => {
    await import("./main");
  });
  // Hydration adopted the nodes it found; a render afresh would have replaced them. A mismatch would also have logged
  // a recoverable error, which fails the test (console guard).
  await vi.waitFor(() => {
    expect(root.querySelector("nav.tabs")).not.toBeNull();
    expect(root.querySelector(".screen")?.hasAttribute("aria-busy")).toBe(false);
  });
  expect(root.querySelector("main h1")).toBe(heading);
  expect(root.querySelector("p.consent")).toBe(consent);
  expect(root.querySelector(".theme-btn")?.getAttribute("aria-label")).toBe(
    "Theme: Dark. Switch to System",
  );
});

test("planning#300 the prerendered Settings page hydrates without a mismatch, then shows the saved theme and pace", async () => {
  window.history.replaceState(null, "", "/settings");
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html, title } = await prerender();
  expect(title).toBe("Settings · Metro Station Finder");
  const page = document.createElement("div");
  page.innerHTML = html;
  // Firefox would restore a reloaded page's choice over the saved one, which hydration keeps: no control lets it.
  for (const radio of page.querySelectorAll("input"))
    expect(radio.getAttribute("autocomplete")).toBe("off");
  // The build cannot know the rider's choices: the markup checks System and Normal.
  expect(page.querySelector<HTMLInputElement>('input[name="theme"][value="system"]')?.checked).toBe(
    true,
  );
  expect(page.querySelector<HTMLInputElement>('input[name="pace"][value="normal"]')?.checked).toBe(
    true,
  );
  localStorage.setItem("msf:v1:theme", "dark");
  localStorage.setItem("msf:v1:pace", "slower");
  document.documentElement.setAttribute("data-theme", "dark");
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/settings";
  root.innerHTML = html;
  document.body.append(root);
  const heading = root.querySelector("main h1");
  await act(async () => {
    await import("./main");
  });
  // A mismatch would have logged a recoverable error, which fails the test (console guard).
  await vi.waitFor(() => {
    expect(root.querySelector(".screen")?.hasAttribute("aria-busy")).toBe(false);
    expect(root.querySelector<HTMLInputElement>('input[name="theme"][value="dark"]')?.checked).toBe(
      true,
    );
    expect(
      root.querySelector<HTMLInputElement>('input[name="pace"][value="slower"]')?.checked,
    ).toBe(true);
  });
  expect(root.querySelector("main h1")).toBe(heading);
});

test("planning#300 a link with a query draws its screen afresh straight over the prerendered page, never a pending one", async () => {
  window.history.replaceState(null, "", "/station");
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html } = await prerender();
  window.history.replaceState(null, "", "/station?station=farmgate");
  vi.resetModules();
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/station";
  root.innerHTML = html;
  document.body.append(root);
  // Every state the root passes through: the bare page, then the station's, with no pending screen between.
  const seen: string[] = [];
  const observer = new MutationObserver(() => {
    if (root.querySelector(".lazy") !== null) seen.push("pending");
    const heading = root.querySelector("main h1")?.textContent;
    if (heading !== undefined && seen.at(-1) !== heading) seen.push(heading);
  });
  observer.observe(root, { childList: true, subtree: true });
  await act(async () => {
    await import("./main");
  });
  await vi.waitFor(() => {
    expect(root.querySelector("main h1")?.textContent).toBe("Farmgate");
  });
  observer.disconnect();
  expect(seen).not.toContain("pending");
  expect(seen.at(-1)).toBe("Farmgate");
  expect(root.querySelector(".screen")?.hasAttribute("aria-busy")).toBe(false);
  // planning#305: the old link becomes the station's own page.
  await vi.waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe("/station/farmgate");
  });
});

test("planning#305 a station's own page is prerendered with its name and title, and hydrates without a mismatch", async () => {
  window.history.replaceState(null, "", "/station/farmgate");
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html, title } = await prerender();
  expect(title).toBe("Farmgate station · Metro Station Finder");
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/station/farmgate";
  root.innerHTML = html;
  document.body.append(root);
  const heading = root.querySelector("main h1");
  expect(heading?.textContent).toBe("Farmgate");
  await act(async () => {
    await import("./main");
  });
  // A mismatch would have logged a recoverable error, which fails the test (console guard).
  await vi.waitFor(() => {
    expect(root.querySelector(".screen")?.hasAttribute("aria-busy")).toBe(false);
  });
  expect(root.querySelector("main h1")).toBe(heading);
  expect(window.location.pathname + window.location.search).toBe("/station/farmgate");
});

test("planning#306 a fare pair's own page is prerendered with its ticket, and hydrates without a mismatch", async () => {
  window.history.replaceState(null, "", "/fare/uttara-north/motijheel");
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html, title } = await prerender();
  expect(title).toBe("Uttara North to Motijheel fare · Metro Station Finder");
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/fare/uttara-north/motijheel";
  root.innerHTML = html;
  document.body.append(root);
  const ticket = root.querySelector(".ticket");
  expect(
    [...(ticket?.querySelectorAll(".ticket__end-name") ?? [])].map((end) => end.textContent),
  ).toEqual(["Uttara North", "Motijheel"]);
  await act(async () => {
    await import("./main");
  });
  // A mismatch would have logged a recoverable error, which fails the test (console guard).
  await vi.waitFor(() => {
    expect(root.querySelector(".screen")?.hasAttribute("aria-busy")).toBe(false);
  });
  // Hydration adopted the painted ticket; the screen wrote nothing back over the pair's page.
  expect(root.querySelector(".ticket")).toBe(ticket);
  expect(window.location.pathname + window.location.search).toBe("/fare/uttara-north/motijheel");
});

test("planning#306 an old fare link with both ends renders afresh, then becomes the pair's own page with no new history entry", async () => {
  vi.resetModules();
  window.history.replaceState(null, "", "/fare");
  const { prerender } = await import("./prerender");
  const { html } = await prerender();
  window.history.replaceState(null, "", "/fare?from=uttara-north&to=motijheel");
  const entries = window.history.length;
  vi.resetModules();
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/fare";
  root.innerHTML = html;
  document.body.append(root);
  await act(async () => {
    await import("./main");
  });
  await vi.waitFor(() => {
    expect(root.querySelector(".ticket")).not.toBeNull();
  });
  await vi.waitFor(() => {
    expect(window.location.pathname + window.location.search).toBe("/fare/uttara-north/motijheel");
  });
  expect(window.history.length).toBe(entries);
});

test("planning#305 a page served at a URL it was not built for renders afresh, never hydrates", async () => {
  vi.resetModules();
  const { prerender } = await import("./prerender");
  const { html } = await prerender();
  // The SPA page (`/`) answers a station page the line lacks.
  window.history.replaceState(null, "", "/station/not-a-station");
  vi.resetModules();
  const root = document.createElement("div");
  mounted = root;
  root.id = "root";
  root.dataset["page"] = "/";
  root.innerHTML = html;
  document.body.append(root);
  const painted = root.querySelector("main h1");
  await act(async () => {
    await import("./main");
  });
  // Hydrating home markup as Station detail would log a recoverable error (console guard); a fresh render replaces it.
  await vi.waitFor(() => {
    expect(root.querySelector("main h1")?.textContent).toBe("Station");
  });
  expect(root.querySelector("main h1")).not.toBe(painted);
  expect(window.location.pathname).toBe("/station");
});
