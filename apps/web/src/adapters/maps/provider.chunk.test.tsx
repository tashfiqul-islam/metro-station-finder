import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { assertNoUnexpectedConsoleError } from "../../../test-support/console-guard";
import { useMaps } from "./context";
import { MapsProvider } from "./provider";

// The adapter chunk cannot be fetched (offline at the first request, a stale hashed name after a deploy).
vi.mock("./index", () => {
  throw new Error("chunk 404 https://example.invalid/assets/maps.js");
});

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

function Probe() {
  const { status, load } = useMaps();
  return (
    <button type="button" onClick={load}>
      {status}
    </button>
  );
}

test("METRO-177 an adapter chunk that cannot be fetched reads as unavailable, with no cause shown or logged", async () => {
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

test("METRO-177 a provider gone before the chunk answers updates nothing", async () => {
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
