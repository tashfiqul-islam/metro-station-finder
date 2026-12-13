import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { AppRoutes } from "./AppRoutes";
import { ErrorBoundary } from "./error-boundary";
import { navigate } from "./navigation";
import { defineRoute, stationParam } from "./routes";
import type { ParamValues, RouteTable, ScreenProps } from "./routes";

const tripParams = { from: stationParam };

function Home({ setMap }: ScreenProps) {
  const [typed, setTyped] = useState("");
  useEffect(() => {
    setMap(<p>Home map</p>);
    return () => setMap(null);
  }, [setMap]);
  return (
    <>
      <h1>Home screen</h1>
      <label>
        Note
        <input value={typed} onChange={(event) => setTyped(event.target.value)} />
      </label>
    </>
  );
}

function Trip({ params }: ScreenProps<ParamValues<typeof tripParams>>) {
  return (
    <>
      <h1>Trip screen</h1>
      <p>From: {params.from ?? "none"}</p>
    </>
  );
}

function Headless() {
  return <p>No heading here</p>;
}

const table: RouteTable = [
  defineRoute({
    path: "/",
    title: "Home title",
    params: {},
    load: () => Promise.resolve({ default: Home }),
  }),
  defineRoute({
    path: "/trip",
    title: "Trip title",
    params: tripParams,
    load: () => Promise.resolve({ default: Trip }),
  }),
];

const go = async (to: string): Promise<void> => {
  await act(async () => {
    navigate(to);
  });
};
const status = (): string | null =>
  document.querySelector("output.route-status")?.textContent ?? null;

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  document.title = "Page title";
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-169 AC1 navigate('/trip?from=<station id>') renders the route with a typed from", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip?from=mirpur-11");
  expect(await screen.findByText("From: mirpur-11")).toBeTruthy();
  expect(window.location.search).toBe("?from=mirpur-11");
});

test("METRO-169 AC1 an unknown param or a refused value is dropped from the URL and the screen gets none", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  for (const search of ["?from=mirpur-11&extra=1", "?from=Sample%20Town", "?to=pallabi"]) {
    await go(`/trip${search}`);
    expect(await screen.findByText("From: none"), search).toBeTruthy();
    expect(window.location.pathname + window.location.search, search).toBe("/trip");
  }
});

test("METRO-169 AC1 a deep link with a coordinate-shaped value is dropped from the URL in place", async () => {
  window.history.replaceState(null, "", "/trip?from=12.34%2C56.78");
  const length = window.history.length;
  render(<AppRoutes routes={table} />);
  expect(await screen.findByText("From: none")).toBeTruthy();
  expect(window.location.href).not.toMatch(/12\.34/u);
  expect(window.location.search).toBe("");
  expect(window.history.length).toBe(length);
});

test("METRO-169 AC2 the first load sets the route's title and moves no focus or announcement", async () => {
  window.history.replaceState(null, "", "/trip?from=pallabi");
  // A fresh page: the navigation count lives in the module, and other tests in this file navigate.
  vi.resetModules();
  const { AppRoutes: FirstLoad } = await import("./AppRoutes");
  render(<FirstLoad routes={table} />);
  const heading = await screen.findByRole("heading", { name: "Trip screen" });
  expect(document.title).toBe("Trip title");
  expect(document.activeElement).not.toBe(heading);
  expect(status()).toBe("");
});

test("METRO-169 AC2 after a navigation the title is the route's, focus is on its h1 and the status names it", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip");
  const trip = await screen.findByRole("heading", { name: "Trip screen" });
  expect(document.title).toBe("Trip title");
  expect(document.activeElement).toBe(trip);
  // Focusable by script, never a Tab stop.
  expect(trip.tabIndex).toBe(-1);
  expect(status()).toBe("Trip title");

  // Back to a kept screen: shown again, so it takes focus again.
  // Back: the browser changes the URL, then fires `popstate`.
  await act(async () => {
    window.history.replaceState(null, "", "/");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  const home = await screen.findByRole("heading", { name: "Home screen" });
  expect(document.title).toBe("Home title");
  expect(document.activeElement).toBe(home);
  expect(status()).toBe("Home title");
});

test("METRO-169 AC3 a visited screen keeps its state and its map comes back when it is shown again", async () => {
  render(<AppRoutes routes={table} />);
  const input = await screen.findByRole<HTMLInputElement>("textbox", { name: "Note" });
  await act(async () => {
    input.focus();
    // A controlled input: set the value the way the browser does, then tell React.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "kept");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(screen.getByText("Home map")).toBeTruthy();
  await go("/trip");
  await screen.findByRole("heading", { name: "Trip screen" });
  // Hidden, not unmounted; and its map is gone while another screen shows.
  expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
  expect(screen.queryByText("Home map")).toBeNull();
  await go("/");
  expect(await screen.findByText("Home map")).toBeTruthy();
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Note" })).toBe(input);
  expect(input.value).toBe("kept");
});

test("METRO-169 a hidden screen keeps the query it was last shown with", async () => {
  render(<AppRoutes routes={table} />);
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/trip?from=pallabi");
  await screen.findByText("From: pallabi");
  await go("/");
  await screen.findByRole("heading", { name: "Home screen" });
  // Hidden, it still renders the query it was last shown with, not the home screen's.
  expect(screen.getByText("From: pallabi")).toBeTruthy();
  // Shown again, the URL decides.
  await go("/trip");
  expect(await screen.findByText("From: none")).toBeTruthy();
});

test("METRO-169 a routed screen with no h1 fails visibly on arrival", async () => {
  const errorSpy = vi.spyOn(console, "error").mockImplementation(vi.fn());
  const headless: RouteTable = [
    ...table,
    defineRoute({
      path: "/headless",
      title: "Headless",
      params: {},
      load: () => Promise.resolve({ default: Headless }),
    }),
  ];
  render(
    <ErrorBoundary>
      <AppRoutes routes={headless} />
    </ErrorBoundary>,
  );
  await screen.findByRole("heading", { name: "Home screen" });
  await go("/headless");
  expect((await screen.findByRole("alert")).textContent).toContain("Something went wrong");
  errorSpy.mockRestore();
});
