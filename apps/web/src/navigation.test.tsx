import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { canGoBackInApp } from "./navigate";
import {
  Link,
  navigate,
  setRoutePaths,
  useNavigations,
  usePathname,
  useSearch,
} from "./navigation";

function Path() {
  return <p>{usePathname()}</p>;
}

function Where() {
  return (
    <p>
      {usePathname()}|{useSearch()}|{useNavigations()}
    </p>
  );
}

/** The text `Where` shows: path, query and the navigation count. */
const where = (): string => screen.getByRole("paragraph").textContent;
/** Path and query only: the navigation count is the page's, kept across tests. */
const place = (): string => where().split("|").slice(0, 2).join("|");

const goTo = (path: string): void => {
  window.history.replaceState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
  // The route table AppRoutes registers in the app; these tests have none of their own.
  setRoutePaths(["/", "/x", "/to", "/start"]);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

test("METRO-159 usePathname reads the pathname", () => {
  window.history.replaceState(null, "", "/start");
  render(<Path />);
  expect(screen.getByText("/start")).toBeTruthy();
});

test("METRO-159 Back and Forward (popstate) update the pathname, and an unmounted component stops listening", () => {
  const view = render(<Path />);
  act(() => {
    goTo("/b");
  });
  expect(screen.getByText("/b")).toBeTruthy();
  const remove = vi.spyOn(window, "removeEventListener");
  view.unmount();
  expect(remove).toHaveBeenCalledWith("popstate", expect.any(Function));
  remove.mockRestore();
});

test("METRO-169 navigate pushes a history entry and counts an arrival; a replace does neither", () => {
  render(<Where />);
  const before = Number(where().split("|")[2]);
  const length = window.history.length;
  act(() => {
    navigate("/x?from=pallabi");
  });
  expect(where()).toBe(`/x|?from=pallabi|${String(before + 1)}`);
  expect(window.history.length).toBe(length + 1);
  act(() => {
    navigate("/x", { replace: true });
  });
  expect(where()).toBe(`/x||${String(before + 1)}`);
  expect(window.history.length).toBe(length + 1);
  act(() => {
    goTo("/y");
  });
  expect(where()).toBe(`/y||${String(before + 2)}`);
});

test("METRO-169 AC4 navigate refuses another origin and a position-like query before the URL changes", () => {
  window.history.replaceState(null, "", "/start");
  expect(() => navigate("https://example.com/")).toThrow(RangeError);
  for (const to of ["/x?from=12.3%2C56.7", "/x?at=1.5", "/x?12.3=1"])
    expect(() => navigate(to), to).toThrow("A position never goes into the URL");
  // Only a route's own path (a trailing slash allowed), and a fragment only as a lowercase slug.
  for (const to of ["/at/23/90", "/12.34,56.78", "/x/12-34-56-78", "/nowhere"])
    expect(() => navigate(to), to).toThrow("navigate() takes the path of a route");
  for (const to of ["/x#1.5", "/#23n90", "/#Main", "/#a_b"])
    expect(() => navigate(to), to).toThrow("navigate() takes a fragment that is a lowercase slug");
  expect(window.location.pathname + window.location.search).toBe("/start");
});

test("METRO-169 navigate takes a route's path with or without a trailing slash, and a slug fragment", () => {
  for (const to of ["/", "/x/", "/#main-content", "/x?from=pallabi#part-2"]) {
    act(() => {
      navigate(to);
    });
    expect(window.location.href.endsWith(to), to).toBe(true);
  }
});

test("planning#305 a station's page reads as its route's form, and navigate takes it but never a position in the path", () => {
  setRoutePaths(["/", "/station"]);
  window.history.replaceState(null, "", "/station/farmgate");
  render(<Where />);
  expect(place()).toBe("/station|?station=farmgate");
  act(() => {
    goTo("/station/farmgate/?from=pallabi");
  });
  // A query after the page joins the station's, so the route refuses it as any query it does not take.
  expect(place()).toBe("/station|?station=farmgate&from=pallabi");
  act(() => {
    navigate("/station/motijheel");
  });
  expect(place()).toBe("/station|?station=motijheel");
  expect(window.location.pathname).toBe("/station/motijheel");
  for (const to of ["/station/23.8,90.4", "/station/23%2E8%2C90%2E4"])
    expect(() => navigate(to), to).toThrow("A position never goes into the URL");
  // Only one segment under the route: a deeper path is no route's.
  expect(() => navigate("/station/farmgate/more")).toThrow("navigate() takes the path of a route");
  expect(window.location.pathname).toBe("/station/motijheel");
});

test("planning#304 a page segment is one query value: an & or = in it adds no parameter", () => {
  setRoutePaths(["/", "/station", "/fare"]);
  window.history.replaceState(null, "", "/station/a&to=b");
  render(<Where />);
  expect(place()).toBe("/station|?station=a%26to%3Db");
  act(() => {
    goTo("/fare/a=1/b&c?x=y");
  });
  expect(place()).toBe("/fare|?from=a%3D1&to=b%26c&x=y");
});

test("planning#304 navigate throws URIError on a path with a malformed percent escape, before the URL changes", () => {
  setRoutePaths(["/", "/station"]);
  window.history.replaceState(null, "", "/station/farmgate");
  expect(() => navigate("/station/%E0%A4%A")).toThrow(URIError);
  expect(window.location.pathname).toBe("/station/farmgate");
});

test("planning#306 a fare pair's page reads as its route's form, and navigate takes it but never a position in the path", () => {
  setRoutePaths(["/", "/fare", "/station"]);
  window.history.replaceState(null, "", "/fare/uttara-north/motijheel");
  render(<Where />);
  expect(place()).toBe("/fare|?from=uttara-north&to=motijheel");
  act(() => {
    goTo("/fare/uttara-north/motijheel/?place=x");
  });
  // A query after the page joins the pair's, so the route refuses it as any query it does not take.
  expect(place()).toBe("/fare|?from=uttara-north&to=motijheel&place=x");
  act(() => {
    navigate("/fare/farmgate/agargaon");
  });
  expect(place()).toBe("/fare|?from=farmgate&to=agargaon");
  expect(window.location.pathname).toBe("/fare/farmgate/agargaon");
  for (const to of [
    "/fare/23.8,90.4/motijheel",
    "/fare/motijheel/23.8,90.4",
    "/fare/23%2E8%2C90%2E4/motijheel",
  ])
    expect(() => navigate(to), to).toThrow("A position never goes into the URL");
  // One end alone, or three segments, is no page: those paths are no route's.
  expect(() => navigate("/fare/farmgate")).toThrow("navigate() takes the path of a route");
  expect(() => navigate("/fare/a/b/c")).toThrow("navigate() takes the path of a route");
  expect(window.location.pathname).toBe("/fare/farmgate/agargaon");
});

test("METRO-169 with no route table registered, navigate refuses every path", () => {
  setRoutePaths([]);
  expect(() => navigate("/")).toThrow("navigate() takes the path of a route");
});

test("METRO-169 a plain click on Link navigates in the page; a modified or other-button click is the browser's", () => {
  render(
    <>
      <Where />
      <Link href="/to?from=pallabi" className="go">
        Go
      </Link>
    </>,
  );
  const link = screen.getByRole("link", { name: "Go" });
  expect(link.getAttribute("href")).toBe("/to?from=pallabi");
  expect(link.className).toBe("go");
  // Records whether the link took the click, then stops happy-dom from following an unprevented one.
  const taken: boolean[] = [];
  const record = (event: Event): void => {
    taken.push(event.defaultPrevented);
    event.preventDefault();
  };
  window.addEventListener("click", record);
  const push = vi.spyOn(window.history, "pushState");
  for (const modifier of [
    { metaKey: true },
    { ctrlKey: true },
    { shiftKey: true },
    { altKey: true },
    { button: 1 },
  ])
    fireEvent.click(link, modifier);
  expect(taken).toEqual([false, false, false, false, false]);
  expect(push).not.toHaveBeenCalled();
  act(() => {
    fireEvent.click(link);
  });
  expect(taken.at(-1)).toBe(true);
  expect(push).toHaveBeenCalledTimes(1);
  expect(where().startsWith("/to|?from=pallabi|")).toBe(true);
  window.removeEventListener("click", record);
  push.mockRestore();
});

test("planning#207 before a route table is registered, a plain click on Link is the browser's (a page load)", () => {
  setRoutePaths([]);
  render(<Link href="/">Home</Link>);
  const taken: boolean[] = [];
  const record = (event: Event): void => {
    taken.push(event.defaultPrevented);
    event.preventDefault();
  };
  window.addEventListener("click", record);
  const push = vi.spyOn(window.history, "pushState");
  // No throw from navigate(): the link is left to the browser.
  fireEvent.click(screen.getByRole("link", { name: "Home" }));
  expect(taken).toEqual([false]);
  expect(push).not.toHaveBeenCalled();
  window.removeEventListener("click", record);
  push.mockRestore();
});

test("METRO-169 a fragment-only change (popstate on a #hash) is not an arrival", () => {
  window.history.replaceState(null, "", "/same?from=pallabi");
  render(<Where />);
  const before = where();
  act(() => {
    goTo("/same?from=pallabi#part");
  });
  expect(where()).toBe(before);
  act(() => {
    goTo("/other");
  });
  expect(where()).toBe(`/other||${String(Number(before.split("|")[2]) + 1)}`);
});

test("planning#194 navigate keeps an in-app depth in history.state: one more on a push, the same on a replace", () => {
  // A first load, or an entry another page made, has no depth.
  expect(canGoBackInApp()).toBe(false);
  navigate("/x");
  expect(window.history.state).toEqual({ depth: 1 });
  expect(canGoBackInApp()).toBe(true);
  navigate("/to", { replace: true });
  expect(window.history.state).toEqual({ depth: 1 });
  navigate("/start");
  expect(window.history.state).toEqual({ depth: 2 });
  // A replace on an entry without a depth keeps it at none.
  window.history.replaceState(null, "", "/");
  navigate("/x", { replace: true });
  expect(window.history.state).toEqual({ depth: 0 });
  expect(canGoBackInApp()).toBe(false);
});

test.each([
  ["a string", "depth"],
  ["an object without a depth", { other: 1 }],
  ["a depth that is not a number", { depth: "2" }],
])("planning#194 an entry whose state is %s counts as no in-app depth", (_name, state) => {
  window.history.replaceState(state, "", "/");
  expect(canGoBackInApp()).toBe(false);
  navigate("/x");
  expect(window.history.state).toEqual({ depth: 1 });
});
