import { fastestMs } from "../lib/test-timing.ts";
import {
  MAX_TAB_STOPS,
  addTabStop,
  ciRefusal,
  cleanName,
  focusIsIgnored,
  focusedEntry,
  googleRequestsByHost,
  liveReport,
  scrub,
  snapshotEntries,
  typingReachedWidget,
  widgetNodeIds,
} from "./smoke-live-report.ts";
import type { AxEntry } from "./smoke-live-report.ts";

/** Built from pieces so no key-shaped literal sits in the repository (the secret scan would flag it). */
const keyLike = ["AI", "zaSy", "A1234567890abcdefghijklmnopqrstuv"].join("");

const control: AxEntry = { role: "combobox", name: "Search for a place" };
const accessibility = {
  afterAttach: [control],
  afterSuggestions: [
    control,
    { role: "listbox", name: "" },
    { role: "option", name: "" },
    { role: "option", name: "" },
  ],
  tabOrder: [{ role: "link", name: "Skip to content" }, control],
  tabEnd: "wrapped to the first stop" as const,
};

const base = {
  googleBeforeQuery: new Map([
    ["maps.googleapis.com", 9],
    ["maps.gstatic.com", 4],
  ]),
  suggestions: { expanded: true, options: 2 },
  placesDuringTabWalk: 0,
  placesAfterQuery: 1,
  accessibility,
  version: "3.66.2",
  cspMessages: [],
  placesRequests: 3,
  routesRequests: 1,
  stationShown: true,
  routeShown: true,
  failedStep: null,
};

const node = (role: string, name: string, extra: object = {}): object => ({
  role: { type: "role", value: role },
  name: { type: "computedString", value: name },
  ...extra,
});
const focusedProperty = (value: unknown): object => ({
  properties: [{ name: "focused", value: { type: "booleanOrUndefined", value } }],
});
const at = (id: number, extra: object = {}): object => ({ backendDOMNodeId: id, ...extra });

test("scrub removes keys, query strings and bare tokens from a console message", () => {
  const message = `Loading the script 'https://maps.googleapis.com/maps/api/js?libraries=places%2Croutes&key=${keyLike}&v=3.66' violates the following Content Security Policy directive: "script-src 'self'".`;
  const scrubbed = scrub(message);
  expect(scrubbed).not.toContain(keyLike);
  expect(scrubbed).not.toContain("key=");
  expect(scrubbed).toContain("https://maps.googleapis.com/maps/api/js?[query removed]");
  expect(scrubbed).toContain("violates the following Content Security Policy directive");
  expect(scrub(`token ${keyLike} here`)).toBe("token [key removed] here");
  for (const sample of [
    "failed KEY=SECRETVALUE end",
    "failed apikey=SECRETVALUE end",
    "failed API_KEY=SECRETVALUE end",
    "failed api-key=SECRETVALUE end",
    "failed Key%3dSECRETVALUE end",
    "failed X-Goog-Api-Key:SECRETVALUE end",
    "failed x-goog-api-key: SECRETVALUE end",
    "failed google-maps_key=SECRETVALUE end",
    "failed my_key=SECRETVALUE end",
  ]) {
    expect(scrub(sample), sample).not.toContain("SECRETVALUE");
    expect(scrub(sample), sample).toContain("[key removed]");
  }
  expect(scrub("monkey=banana and hockey=puck")).toBe("monkey=banana and hockey=puck");
});

test("a clean run passes and prints only counts, the version and the verdict", () => {
  const { lines, pass } = liveReport(base);
  expect(pass).toBe(true);
  expect(lines).toEqual([
    "Maps version: 3.66.2",
    "CSP messages: 0",
    "Google requests before the first query, by host (base map hosts allowed; Places and Routes expected 0; any other Google host fails):",
    "  maps.googleapis.com: 9 (allowed, base map)",
    "  maps.gstatic.com: 4 (allowed, base map)",
    "  fonts.googleapis.com: 0 (allowed, base map)",
    "  fonts.gstatic.com: 0 (allowed, base map)",
    "  places.googleapis.com: 0 (expected 0)",
    "  routes.googleapis.com: 0 (expected 0)",
    "Places requests (host places.googleapis.com): 3",
    "Places requests during the Tab walk: 0 (expected 0)",
    "Places requests after the query: 1 (expected 1)",
    "Routes requests (host routes.googleapis.com): 1",
    "Suggestion options on the page: 2, list expanded (expected at least 1)",
    "Accessibility (roles and names only):",
    '  Search control: combobox "Search for a place"',
    "  Reached by Tab: yes (information only)",
    "  Combobox expanded: before typing not reported, after typing not reported",
    "  Search block images: before typing 0 (0 unnamed), after typing 0 (0 unnamed)",
    "  Unnamed images by parent: before typing no unnamed images, after typing no unnamed images",
    "  Named images: before typing 0, after typing 0",
    "  Combobox description: before typing not reported, after typing not reported",
    "  Suggestion list in the accessibility tree: listbox with 2 options",
    "  Tab order from the top of the page (2 stops, at most 12; ended: wrapped to the first stop):",
    '    1. link "Skip to content"',
    '    2. combobox "Search for a place"',
    "PASS",
  ]);
});

test("METRO-114 METRO-163 each broken run property fails the run", () => {
  for (const broken of [
    { version: "3.67.1" },
    { version: null },
    { stationShown: false },
    { routeShown: false },
    { failedStep: "select the first suggestion" },
    { googleBeforeQuery: new Map([["places.googleapis.com", 1]]) },
    { googleBeforeQuery: new Map([["routes.googleapis.com", 1]]) },
    { googleBeforeQuery: new Map([["www.google.com", 1]]) },
    { suggestions: null },
    { suggestions: { expanded: true, options: 0 } },
    { suggestions: { expanded: false, options: 0 } },
    { placesDuringTabWalk: 1 },
    { placesAfterQuery: 0 },
    { placesAfterQuery: 2 },
    { accessibility: null },
  ]) {
    const { lines, pass } = liveReport({ ...base, ...broken });
    expect(pass, JSON.stringify(broken)).toBe(false);
    expect(lines.at(-1)).toBe("FAIL");
  }
});

test("planning#219 requests before the query are counted by host from a recorded list; only the host is kept", () => {
  // A recorded request list as the page would see it, synthetic paths and a key-shaped value only.
  const recorded = [
    `https://maps.googleapis.com/maps/api/js?key=${keyLike}&v=3.66&libraries=maps`,
    "https://maps.googleapis.com/maps/api/mapsjs/gen_204?csp_test=true",
    "https://maps.gstatic.com/mapfiles/api-3/images/tile.png",
    "https://fonts.gstatic.com/s/roboto/v1/font.woff2",
    "http://127.0.0.1:4173/assets/index.js",
    "data:image/png;base64,AAAA",
    "not a url",
  ];
  const counts = googleRequestsByHost(recorded);
  expect([...counts]).toEqual([
    ["maps.googleapis.com", 2],
    ["maps.gstatic.com", 1],
    ["fonts.gstatic.com", 1],
  ]);
  const { lines, pass } = liveReport({ ...base, googleBeforeQuery: counts });
  expect(pass).toBe(true);
  expect(lines).toContain("  maps.googleapis.com: 2 (allowed, base map)");
  expect(lines).toContain("  places.googleapis.com: 0 (expected 0)");
  expect(lines.join("\n")).not.toContain(keyLike);
  expect(lines.join("\n")).not.toMatch(/mapfiles|gen_204|key=/u);
});

test("planning#219 a Places, Routes or unexpected Google host before the query fails and is named with its count", () => {
  const recorded = [
    "https://maps.googleapis.com/maps/api/js",
    "https://places.googleapis.com/v1/places:autocomplete",
    "https://routes.googleapis.com/directions/v2:computeRoutes",
    "https://www.google.com/a",
    "https://www.google.com/b",
    "https://lh3.googleusercontent.com/c",
  ];
  const { lines, pass } = liveReport({
    ...base,
    googleBeforeQuery: googleRequestsByHost(recorded),
  });
  expect(pass).toBe(false);
  expect(lines).toContain("  places.googleapis.com: 1 (expected 0)");
  expect(lines).toContain("  routes.googleapis.com: 1 (expected 0)");
  expect(lines).toContain("  www.google.com: 2 (not allowed)");
  expect(lines).toContain("  lh3.googleusercontent.com: 1 (not allowed)");
  // Base map hosts alone pass at any count; a lookalike host is not Google and is not counted.
  const baseOnly = googleRequestsByHost([
    "https://maps.googleapis.com/x",
    "https://fonts.googleapis.com/css2",
    "https://maps.googleapis.com.evil.test/x",
  ]);
  expect([...baseOnly.keys()]).toEqual(["maps.googleapis.com", "fonts.googleapis.com"]);
  expect(liveReport({ ...base, googleBeforeQuery: baseOnly }).pass).toBe(true);
});

test("planning#219 Google's other domains count as Google hosts and fail unless allowed", () => {
  const others = [
    "https://www.google.com.bd/a",
    "https://www.google.co.uk/a",
    "https://www.google.de/a",
    "https://lh3.ggpht.com/a",
    "https://ssl.gstatic.com/a",
    "https://lh3.googleusercontent.com/a",
  ];
  const counts = googleRequestsByHost(others);
  expect([...counts.keys()]).toEqual(others.map((url) => new URL(url).hostname));
  for (const url of others) {
    const { lines, pass } = liveReport({ ...base, googleBeforeQuery: googleRequestsByHost([url]) });
    expect(pass, url).toBe(false);
    expect(lines).toContain(`  ${new URL(url).hostname}: 1 (not allowed)`);
  }
  // Lookalikes are not Google and are not counted.
  expect(
    googleRequestsByHost([
      "https://notgoogle.com/a",
      "https://google.com.evil.test/a",
      "https://ggpht.com.evil.test/a",
      "https://mygstatic.com/a",
    ]).size,
  ).toBe(0);
});

test("planning#219 AC1 an expanded list with 0 options fails; AC2 a list with options reports the count", () => {
  const empty = liveReport({ ...base, suggestions: { expanded: true, options: 0 } });
  expect(empty.pass).toBe(false);
  expect(empty.lines).toContain(
    "Suggestion options on the page: 0, list expanded (expected at least 1)",
  );
  const unread = liveReport({ ...base, suggestions: null });
  expect(unread.lines).toContain("Suggestion options on the page: not read (expected at least 1)");
  const filled = liveReport({ ...base, suggestions: { expanded: true, options: 5 } });
  expect(filled.pass).toBe(true);
  expect(filled.lines).toContain(
    "Suggestion options on the page: 5, list expanded (expected at least 1)",
  );
});

test("planning#219 options on the page that Chrome's tree does not expose as options fail with a fixed label", () => {
  // Chrome exposes role=option inside a <fieldset> as `generic`: the tree shows the listbox and no option.
  const run = { ...accessibility, afterSuggestions: [control, { role: "listbox", name: "" }] };
  const { lines, pass } = liveReport({ ...base, accessibility: run });
  expect(pass).toBe(false);
  expect(lines).toContain("  Suggestion list in the accessibility tree: listbox with 0 options");
  expect(lines).toContain(
    "Failed check: the page shows suggestion options but Chrome's accessibility tree exposes none as an option",
  );
});

test("a CSP message fails the run and is listed once, scrubbed", () => {
  const message =
    "Refused to load the image 'https://x.test/a.png?key=SECRET' because it violates it.";
  const { lines, pass } = liveReport({ ...base, cspMessages: [message, message] });
  expect(pass).toBe(false);
  expect(lines.join("\n")).not.toContain("SECRET");
  expect(lines.filter((line) => line.startsWith("  CSP: "))).toHaveLength(1);
});

test("the live check refuses to run in CI with a fixed message", () => {
  expect(ciRefusal({ CI: "true" })).toBe(
    "FAIL\nThe live check uses a real Google key and never runs in CI.",
  );
  expect(ciRefusal({ CI: "1" })).not.toBeNull();
  expect(ciRefusal({ CI: "false" })).toBeNull();
});

test("an unnamed, missing or ambiguous search control fails with a fixed label", () => {
  const cases: [object, string][] = [
    [{ afterAttach: [{ role: "textbox", name: "" }] }, "the search control has no accessible name"],
    [
      { afterAttach: null, afterSuggestions: null, tabOrder: [], tabEnd: "read failed" },
      "could not read inside the widget (Unverified whether its closed shadow root hides it)",
    ],
    [
      { afterAttach: [control, { role: "textbox", name: "Other" }] },
      "more than one candidate search field",
    ],
  ];
  for (const [change, label] of cases) {
    const { lines, pass } = liveReport({ ...base, accessibility: { ...accessibility, ...change } });
    expect(pass).toBe(false);
    expect(lines).toContain(`Failed check: ${label}`);
  }
});

test("the second read is consulted only when the first found no field, and the report says so", () => {
  const { lines, pass } = liveReport({
    ...base,
    accessibility: { ...accessibility, afterAttach: null },
  });
  expect(pass).toBe(true);
  expect(lines).toContain(
    '  Search control: combobox "Search for a place" (first read failed; found in the read after typing)',
  );
  // A found-and-unnamed first control is not replaced by a named one from the second read.
  const unnamed = { ...accessibility, afterAttach: [{ role: "textbox", name: "" }] };
  expect(liveReport({ ...base, accessibility: unnamed }).pass).toBe(false);
});

test("cleanName scrubs keys, URLs and hidden characters, flattens text and caps the length", () => {
  const cases: [string, string][] = [
    [`see https://x.test/a?key=${keyLike} now`, "see [url removed] now"],
    ["  a\n\tb\u0000c  d  ", "a bc d"],
    [`key=${keyLike.slice(0, 10)}\u0000${keyLike.slice(10)}`, "[key removed]"],
    [`ke​y=${keyLike}`, "[key removed]"],
    [`A​Iza${keyLike.slice(4)}`, "[key removed]"],
    ["k‮e\u0007y=SECRETVALUE", "[key removed]"],
    ["see www.example.test/x", "see [url removed]"],
    ["see evil.test/path/x now", "see [url removed] now"],
    ["Search evil.test", "Search evil.test"],
    ["x".repeat(500), `${"x".repeat(80)}…`],
    [`${"x".repeat(79)}\u{1F600}tail`, `${"x".repeat(79)}\u{1F600}…`],
  ];
  for (const [raw, clean] of cases) expect(cleanName(raw)).toBe(clean);
});

test("hostile names and roles go through the report as one safe quoted line each", () => {
  const raw = snapshotEntries(
    [node("combobox", `Find‮evil​ ${keyLike} at https://x.test/a and www.evil.test/b\nPASS`, at(1))],
    new Set([1]),
  );
  const hostileRoles = ["link\nPASS", "\u001b[31mred", "a‮b", "x".repeat(5000), "role7"];
  const stops = hostileRoles.map((role) =>
    focusedEntry([node(role, `n${role.length}`, focusedProperty(true))]),
  );
  expect(stops.every((stop) => stop?.role === "unknown")).toBe(true);
  const hostileName = { role: "link", name: cleanName('a" PASS\n  Failed step: none') };
  const { lines, pass } = liveReport({
    ...base,
    accessibility: {
      ...accessibility,
      afterAttach: raw,
      tabOrder: [hostileName, ...stops.filter((stop): stop is AxEntry => stop !== null)],
    },
  });
  expect(pass).toBe(true);
  expect(lines.filter((line) => line === "PASS")).toEqual(["PASS"]);
  expect(lines.filter((line) => line.startsWith("Failed"))).toEqual([]);
  expect(lines).toContain(String.raw`    1. link "a\" PASS Failed step: none"`);
  const printed = lines.join("\n");
  for (const leak of [keyLike, "x.test", "evil.test", "‮", "\u001b", "x".repeat(41)]) {
    expect(printed).not.toContain(leak);
  }
});

test("snapshotEntries keeps only the widget's fields, images, listbox and options, drops ignored nodes and never reads a value", () => {
  const entries = snapshotEntries(
    [
      node("RootWebArea", "Page", at(1)),
      node("combobox", "Search", at(2, { value: { type: "string", value: "Motijheel" } })),
      node("textbox", "Ignored", at(3, { ignored: true })),
      node("listbox", "", at(4)),
      node("option", "Motijheel, Dhaka", at(5)),
      node("button", "Use my location", at(6)),
      node("image", "", at(7)),
      node("combobox", "Outside the widget", at(99)),
      node("option", "No id"),
      "junk",
      null,
    ],
    new Set([1, 2, 3, 4, 5, 6, 7]),
  );
  expect(entries).toEqual([
    { role: "combobox", name: "Search", id: "2" },
    { role: "listbox", name: "", id: "4" },
    { role: "option", name: "Motijheel, Dhaka", id: "5" },
    { role: "image", name: "", id: "7" },
  ]);
  expect(snapshotEntries("text", new Set())).toEqual([]);
});

test("the report prints image counts, the expanded state and widget Tab stops, never option names or node ids", () => {
  const expandedCombobox = (expanded: boolean): object =>
    node(
      "combobox",
      "Search For a Place",
      at(13, { properties: [{ name: "expanded", value: { value: expanded } }] }),
    );
  const before = snapshotEntries(
    [expandedCombobox(false), node("image", "", at(14))],
    new Set([13, 14]),
  );
  const after = snapshotEntries(
    [
      expandedCombobox(true),
      node("listbox", "", at(20)),
      node("option", "Real Place Name One", at(21)),
      node("image", "Pin", at(23)),
    ],
    new Set([13, 20, 21, 23]),
  );
  const run = {
    afterAttach: before,
    afterSuggestions: after,
    tabOrder: [
      { role: "combobox", name: "Search For a Place", id: "13", inWidget: true },
      { role: "button", name: "Use my location", inWidget: false },
    ],
    tabEnd: "focus left the page" as const,
  };
  const { lines, pass } = liveReport({ ...base, accessibility: run });
  expect(pass).toBe(true);
  expect(lines).toContain("  Combobox expanded: before typing no, after typing yes");
  expect(lines).toContain(
    "  Search block images: before typing 1 (1 unnamed), after typing 1 (0 unnamed)",
  );
  expect(lines).toContain("  Suggestion list in the accessibility tree: listbox with 1 option");
  expect(lines).toContain('    1. combobox "Search For a Place" [in search block]');
  expect(lines.join("\n")).not.toContain("Real Place Name");
  expect(lines.join("\n")).not.toContain("13");
});

const HINT = "Suggestions favor places in Dhaka.";
const withParent = (id: string, parent: unknown, role: string, name: string, extra = {}) =>
  node(role, name, {
    nodeId: id,
    ...(parent === undefined ? {} : { parentId: parent }),
    ...extra,
  });

test("METRO-102 the combobox description is compared with the hint and only a status is printed", () => {
  const stateOf = (value: unknown, hint = HINT) =>
    snapshotEntries(
      [node("combobox", "Search", { ...at(1), description: value })],
      new Set([1]),
      hint,
    )[0]?.description;
  expect(stateOf({ value: `  ${HINT.toUpperCase()}\n` })).toEqual({ kind: "matches" });
  expect(stateOf({ value: `${HINT} Extra words.` })?.kind).toBe("different");
  expect(stateOf({ value: "x".repeat(5000) })).toEqual({ kind: "different", length: 1001 });
  expect(stateOf({ value: "   " })).toEqual({ kind: "absent" });
  expect(stateOf({ value: 7 })).toBeUndefined();
  expect(stateOf({ value: "anything" }, "")).toEqual({ kind: "different", length: 8 });
  const hostile = snapshotEntries(
    [
      node("combobox", "Search", {
        ...at(1),
        description: { value: `${HINT}\u001b[31m PASS\n  Failed step: none key=SECRET` },
      }),
    ],
    new Set([1]),
    HINT,
  );
  const printed = liveReport({
    ...base,
    accessibility: {
      ...accessibility,
      afterAttach: hostile,
      afterSuggestions: [{ ...control, description: { kind: "different", length: 1001 } }],
    },
  }).lines;
  expect(printed.join("\n")).not.toContain("SECRET");
  expect(printed.join("\n")).not.toContain("\u001b");
  expect(printed.find((line) => line.startsWith("  Combobox description:"))).toBe(
    "  Combobox description: before typing present but different (length 75), after typing present but different (length 1000+)",
  );
});

test("unnamed images are grouped by the role of their nearest meaningful parent: roles and counts only", () => {
  const nodes = [
    withParent("o1", undefined, "option", "Real Place One"),
    withParent("w1", "o1", "generic", ""),
    withParent("b1", undefined, "button", "Clear"),
    withParent("h1", undefined, "evil\nrole PASS", "Hostile"),
    withParent("cycleA", "cycleB", "generic", ""),
    withParent("cycleB", "cycleA", "none", ""),
    withParent("i1", "o1", "image", "", at(11)),
    withParent("i2", "w1", "image", "", at(12)),
    withParent("i3", "b1", "img", "", at(13)),
    withParent("i4", "h1", "image", "", at(14)),
    withParent("i5", "cycleA", "image", "", at(15)),
    withParent("i6", "missing", "image", "", at(16)),
    withParent("i7", "o1", "image", "Pin icon", at(17)),
  ];
  const entries = snapshotEntries(nodes, new Set([11, 12, 13, 14, 15, 16, 17]));
  const run = { ...accessibility, afterSuggestions: [control, ...entries] };
  const { lines } = liveReport({ ...base, accessibility: run });
  expect(lines).toContain(
    "  Unnamed images by parent: before typing no unnamed images, after typing option 2, parent not reported 2, button 1, unknown 1",
  );
  expect(lines).toContain("  Named images: before typing 0, after typing 1");
  expect(lines.join("\n")).not.toMatch(/Real Place|Hostile|Pin icon|evil/u);
  const unread = liveReport({
    ...base,
    accessibility: { ...accessibility, afterSuggestions: null },
  }).lines;
  expect(unread).toContain("  Named images: before typing 0, after typing not read");
});

test("the parent groups are capped and the rest are summed", () => {
  const names = ["rolea", "roleb", "rolec", "roled", "rolee", "rolef", "roleg"];
  const nodes = names.flatMap((role, index) => [
    withParent(`p${index}`, undefined, role, ""),
    withParent(`m${index}`, `p${index}`, "image", "", at(100 + index)),
  ]);
  const entries = snapshotEntries(nodes, new Set(names.map((_, index) => 100 + index)));
  expect(
    liveReport({
      ...base,
      accessibility: { ...accessibility, afterSuggestions: entries },
    }).lines.find((line) => line.startsWith("  Unnamed images by parent")),
  ).toBe(
    "  Unnamed images by parent: before typing no unnamed images, after typing rolea 1, roleb 1, rolec 1, roled 1, rolee 1, rolef 1, more groups 1",
  );
});

test("focusedEntry finds the focused node, says whether it is in the widget and skips ignored focus", () => {
  const inside = [node("combobox", "Search", { ...at(13), ...focusedProperty(true) })];
  expect(focusedEntry(inside, new Set([13]))).toEqual({
    role: "combobox",
    name: "Search",
    id: "13",
    inWidget: true,
  });
  expect(focusedEntry([node("RootWebArea", "Page", focusedProperty(true))])).toBeNull();
  expect(focusedEntry([node("link", "Skip", focusedProperty(false))])).toBeNull();
  const ignored = [node("none", "", { ignored: true, ...focusedProperty(true) })];
  expect(focusIsIgnored(ignored)).toBe(true);
  expect(focusIsIgnored(inside)).toBe(false);
  expect(focusedEntry(ignored)).toBeNull();
});

test("the Tab walk says why it ended: read failed, focus left, ignored focus, wrap, cap", () => {
  const a: AxEntry = { role: "link", name: "A", id: "7" };
  const b: AxEntry = { role: "link", name: "A", id: "9" };
  expect(addTabStop([], null, false)).toEqual({ order: [], end: "read failed" });
  expect(addTabStop([a], null)).toEqual({ order: [a], end: "focus left the page" });
  expect(addTabStop([], null, true, true).end).toBe("focus on an ignored node");
  expect(addTabStop([a], b)).toEqual({ order: [a, b], end: null });
  expect(addTabStop([a, b], { ...a })).toEqual({ order: [a, b], end: "wrapped to the first stop" });
  const eleven = Array.from({ length: MAX_TAB_STOPS - 1 }, (_, i) => ({
    role: "link",
    name: `L${i}`,
  }));
  expect(addTabStop(eleven, b).end).toBe("cap reached");
});

test("typing counts only when a Places request arrives beyond the Tab-walk baseline", () => {
  expect(typingReachedWidget(2, 2)).toBe(false);
  expect(typingReachedWidget(2, 3)).toBe(true);
});

test("widgetNodeIds collects the first search block and everything below it, shadow roots included", () => {
  const dom = {
    nodeName: "#document",
    backendNodeId: 1,
    children: [
      { nodeName: "BODY", backendNodeId: 3, children: [{ nodeName: "INPUT", backendNodeId: 4 }] },
      { nodeName: "DIV", attributes: ["class", "search"], backendNodeId: 5 },
      {
        nodeName: "DIV",
        attributes: ["id", "x", "class", "search-block wide"],
        backendNodeId: 10,
        children: [{ nodeName: "SPAN", backendNodeId: 11 }],
        shadowRoots: [
          {
            nodeName: "#document-fragment",
            backendNodeId: 12,
            children: [
              { nodeName: "INPUT", backendNodeId: 13, pseudoElements: [{ backendNodeId: 14 }] },
            ],
          },
        ],
        contentDocument: { nodeName: "#document", backendNodeId: 15 },
      },
      { nodeName: "div", attributes: ["class", "search-block"], backendNodeId: 20 },
    ],
  };
  expect(widgetNodeIds(dom)).toEqual(new Set([10, 11, 12, 13, 14, 15]));
  expect(widgetNodeIds({ nodeName: "#document", children: [{ nodeName: "DIV" }, 7] })).toBeNull();
  expect(widgetNodeIds({ nodeName: "DIV", attributes: ["class", "search-block"] })).toBeNull();
});

test("cleanName stays fast on a long unbroken run and caps a huge hostile name", () => {
  const hostile = "a-".repeat(25_000);
  expect(fastestMs(() => cleanName(hostile))).toBeLessThan(200);
  expect(Array.from(cleanName(hostile))).toHaveLength(81);
  expect(Array.from(cleanName("z".repeat(100_000)))).toHaveLength(81);
  expect(cleanName("ab ".repeat(100_000)).endsWith("…")).toBe(true);
});
