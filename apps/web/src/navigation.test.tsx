import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";

import { Link, navigate, useNavigations, usePathname, useSearch } from "./navigation";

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

const goTo = (path: string): void => {
  window.history.replaceState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
};

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
beforeEach(() => {
  window.history.replaceState(null, "", "/");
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
  // The same rule for the path and the fragment.
  for (const to of ["/12.34,56.78", "/x/12-34-56-78", "/x#12.3"])
    expect(() => navigate(to), to).toThrow("A position never goes into the URL");
  expect(window.location.pathname + window.location.search).toBe("/start");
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
