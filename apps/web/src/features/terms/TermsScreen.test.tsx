import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";

import { setRoutePaths } from "../../navigation";
import { termsLinks } from "./copy";
import TermsScreen from "./TermsScreen";

beforeAll(() => {
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(cleanup);
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});

const SECTIONS = [
  ["terms-google", "What goes to Google"],
  ["terms-server", "What reaches our server"],
  ["terms-device", "On your device"],
  ["terms-about", "What the app is"],
  ["terms-data", "Fares and stations"],
  ["terms-warranty", "No warranty"],
  ["terms-maps", "Google Maps"],
  ["terms-changes", "Changes to this page"],
  ["terms-contact", "Contact"],
] as const;

const show = () => render(<TermsScreen params={{}} />);
const link = (name: string): HTMLAnchorElement => screen.getByRole("link", { name });
const region = (name: string): HTMLElement => screen.getByRole("region", { name });

test("planning#356 Back goes to Settings when the app has no history to go back to; a modified click is the browser's", () => {
  setRoutePaths(["/settings", "/terms"]);
  window.history.replaceState(null, "", "/terms");
  try {
    show();
    const back = screen.getByRole("link", { name: "Back" });
    expect(back.getAttribute("href")).toBe("/settings");
    // A plain click navigates in the page; a modified click is left to the browser (a new tab).
    expect(fireEvent.click(back)).toBe(false);
    expect(window.location.pathname).toBe("/settings");
    expect(fireEvent.click(back, { ctrlKey: true })).toBe(true);
  } finally {
    setRoutePaths([]);
    window.history.replaceState(null, "", "/");
  }
});

test("planning#356 one h1, the dek, the updated line and the four key facts", () => {
  show();
  expect(screen.getAllByRole("heading", { level: 1 }).map((h) => h.textContent)).toEqual([
    "Terms and privacy",
  ]);
  expect(screen.getByText(/^Updated 24 December 2026 · 2 min read$/u)).toBeTruthy();
  const facts = within(screen.getByRole("list", { name: "Key facts" })).getAllByRole("listitem");
  expect(facts.map((fact) => fact.textContent)).toEqual([
    "Free, no accounts",
    "No cookies of ours",
    "Your position never reaches our server",
    "Dhaka only",
  ]);
});

test("planning#368 each section is an h2 in order with its icon; its detail sits in a disclosure named for it, under the In short line", () => {
  show();
  expect(screen.getAllByRole("heading", { level: 2 }).map((h) => [h.id, h.textContent])).toEqual(
    SECTIONS.map(([id, title]) => [id, title]),
  );
  for (const [, title] of SECTIONS)
    expect(region(title).querySelector(".terms__section-head svg")).not.toBeNull();
  // Sections with an In short line and more to say: the In short line shows, the rest is one disclosure.
  const disclosed = [
    "What goes to Google",
    "What reaches our server",
    "On your device",
    "What the app is",
    "Fares and stations",
    "No warranty",
  ];
  expect(
    [...document.querySelectorAll("details > summary")].map((summary) => summary.textContent),
  ).toEqual(disclosed.map((title) => `Details: ${title}`));
  for (const title of disclosed) {
    const section = region(title);
    expect(section.querySelector(":scope > .terms__short")?.textContent).toMatch(/^In short: /u);
    expect(section.querySelector("details")?.open).toBe(false);
  }
  // Changes has only its In short line; Google Maps and Contact show their text, never behind a disclosure.
  for (const title of ["Changes to this page", "Google Maps", "Contact"])
    expect(region(title).querySelector("details")).toBeNull();
});

test("planning#356 the Google Maps notice of Maps Platform Terms §3.2.2(a)(i) names and links both documents", () => {
  show();
  expect(region("Google Maps").textContent).toContain(
    "This app includes Google Maps features and content. Your use of Google Maps features and content is subject to the Google Maps End User Additional Terms of Service and the Google Privacy Policy.",
  );
  expect(link("Google Maps End User Additional Terms of Service").href).toBe(
    "https://maps.google.com/help/terms_maps/",
  );
  expect(link("Google Privacy Policy").href).toBe("https://policies.google.com/privacy");
  expect(link("OpenStreetMap contributors").href).toBe(termsLinks.osm);
  expect(link("GitHub").href).toBe(termsLinks.issues);
});

test("planning#356 the privacy facts match planning#353 and the offline worker", () => {
  show();
  const google = region("What goes to Google").textContent;
  expect(google).toContain(
    "The map loads from Google when you open Nearby (with Data Saver on or on a slow connection, only when you search, move the map or ask for it), so Google receives your IP address and the address of this site.",
  );
  expect(google).toContain("the address of this site");
  expect(google).not.toContain("the address of this page");
  expect(region("What reaches our server").textContent).toContain(
    "In short: Never your position or the place you choose.",
  );
  const device = region("On your device").textContent;
  expect(device).toContain("Cookies. The app sets none.");
  expect(device).toContain("The app usually keeps a copy of its own files");
});

test("planning#356 the fare dates come from the dataset, and the page says to check at the station", () => {
  show();
  const data = region("Fares and stations").textContent;
  expect(data).toContain(
    "From the DTCA fare notice dated 8 September 2022, last checked against the official table on 5 November 2026.",
  );
  expect(data).toContain("The notice at the station is the final word.");
  // planning#368: the map data attribution and the station notice show without opening the disclosure; the fare
  // dates are its detail.
  expect(link("OpenStreetMap contributors").closest("details")).toBeNull();
  expect(
    screen.getByText(/The notice at the station is the final word\./u).closest("details"),
  ).toBeNull();
  expect(screen.getByText(/From the DTCA fare notice dated/u).closest("details")).not.toBeNull();
  for (const name of ["Google Maps End User Additional Terms of Service", "Google Privacy Policy"])
    expect(link(name).closest("details")).toBeNull();
  expect(region("No warranty").textContent).toContain("provided as is, without warranty");
});

test("planning#355 planning#367 the Google section covers walking and car routes either way, and directions from or to the station", () => {
  show();
  expect(
    screen.getByText(
      "Your position, or the place you chose, goes to Google to work out the walking or car route between it and the station.",
    ),
  ).toBeTruthy();
  expect(
    screen.getByText(
      "When you press it, Google Maps opens with the station and, if you searched for a place, the name, address line and Google place ID of that place. Your position is never in the link.",
    ),
  ).toBeTruthy();
});
