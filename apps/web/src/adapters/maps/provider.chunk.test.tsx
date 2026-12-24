import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { assertNoUnexpectedConsoleError } from "../../../test-support/console-guard";
import { useMaps } from "./context";
import { openMaps } from "./open";
import { MapsProvider } from "./provider";

// The adapter chunk cannot be fetched (offline at the first request, a stale hashed name after a deploy).
vi.mock("./index", () => {
  throw new Error("chunk 404 https://example.invalid/assets/maps.js");
});

afterEach(cleanup);

function Probe() {
  const { status, load } = useMaps();
  return (
    <button type="button" onClick={load}>
      {status}
    </button>
  );
}

test("an adapter chunk that cannot be fetched reads as unavailable, with no cause shown or logged", async () => {
  render(
    <MapsProvider apiKey="fake-key-for-tests">
      <Probe />
    </MapsProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "idle" }));
  expect(screen.getByRole("button", { name: "loading" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: "unavailable" })).toBeTruthy();
  expect(document.body.textContent).not.toContain("404");
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});

test("a provider gone before the chunk answers updates nothing", async () => {
  const view = render(
    <MapsProvider apiKey="fake-key-for-tests">
      <Probe />
    </MapsProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "idle" }));
  view.unmount();
  await act(async () => {
    await Promise.resolve();
  });
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});

test("the early ask drops a chunk that cannot be fetched, with nothing thrown or logged", async () => {
  const wanted = vi.fn<() => boolean>(() => true);
  openMaps(wanted, "fake-key-for-tests");
  expect(wanted).toHaveBeenCalledTimes(1);
  await import("./index").catch(() => null);
  expect(assertNoUnexpectedConsoleError).not.toThrow();
});
