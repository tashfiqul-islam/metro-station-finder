import { cleanup, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { termsCopy, termsLinks } from "./copy";
import TermsScreen from "./TermsScreen";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const link = (name: string): HTMLAnchorElement => screen.getByRole("link", { name });

test("planning#356 the page has one h1 and a titled section for each topic", () => {
  render(<TermsScreen params={{}} />);
  expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
    "Terms and privacy",
  ]);
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
    "Google Maps",
    "What goes to Google",
    "What reaches our server",
    "On your device",
    "Contact",
  ]);
  // Each section is a region named by its own heading.
  expect(screen.getByRole("region", { name: "Google Maps" })).toBeTruthy();
});

test("planning#356 the Google Maps notice of Maps Platform Terms §3.2.2(a)(i) names and links both documents", () => {
  render(<TermsScreen params={{}} />);
  const notice = screen.getByRole("region", { name: "Google Maps" }).textContent;
  expect(notice).toContain("This app includes Google Maps features and content.");
  expect(notice).toContain(
    "Your use of Google Maps features and content is subject to the Google Maps End User Additional Terms of Service and the Google Privacy Policy.",
  );
  expect(link("Google Maps End User Additional Terms of Service").href).toBe(
    "https://maps.google.com/help/terms_maps/",
  );
  expect(link("Google Privacy Policy").href).toBe("https://policies.google.com/privacy");
  expect(link("GitHub").href).toBe(termsLinks.issues);
});

test("planning#356 the page states what goes to Google, what reaches our server and what the device keeps", () => {
  const { container } = render(<TermsScreen params={{}} />);
  const text = container.textContent;
  for (const line of [...termsCopy.sent, ...termsCopy.ours, ...termsCopy.device])
    expect(text).toContain(line);
  expect(text).toContain("never reach our server");
  expect(text).toContain("The app sets no cookies.");
  // planning#353: Google loads on open only on map screens, and waits under Data Saver; the shell is not always kept.
  expect(text).toContain(
    "On screens with a map, the map loads from Google when the screen opens. With Data Saver on, it waits until you ask for it.",
  );
  expect(text).toContain("the address of this site");
  expect(text).not.toContain("the address of this page");
  expect(text).toContain("It usually keeps a copy of its own files");
});
