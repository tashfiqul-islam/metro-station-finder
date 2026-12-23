import { DHAKA_AREA } from "@metro/core";
import { expect, test, vi } from "vitest";
import type { Mock } from "vitest";

import { createPlaceSearch, MAX_PLACES, PLACE_FIELDS, REGION_CODES } from "./place-search";
import type { PlacesApi, PredictionLike, SuggestionLike, SuggestRequest } from "./place-search";

/** The area the caller passes (planning#336): the adapter holds no area or station data of its own. */
const AREA = DHAKA_AREA;

class FakeToken {
  static made = 0;
  readonly id: number;
  constructor() {
    FakeToken.made += 1;
    this.id = FakeToken.made;
  }
}

type Located = { lat(): number; lng(): number } | null | undefined;

type FetchFields = (request: { fields: string[] }) => Promise<unknown>;

/** A place as Google gives it: `location` is not there until `fetchFields` has resolved, so reading it early throws. */
interface FakePlace {
  fetchFields: Mock<FetchFields>;
  readonly location: Located;
}

function place(lat: number, lng: number, answer: "found" | "null" | "undefined" = "found") {
  let fetched = false;
  const fake: FakePlace = {
    fetchFields: vi.fn<FetchFields>(() => {
      fetched = true;
      return Promise.resolve({});
    }),
    get location(): Located {
      if (!fetched) throw new Error("location read before fetchFields resolved");
      if (answer === "null") return null;
      if (answer === "undefined") return undefined;
      return { lat: () => lat, lng: () => lng };
    },
  };
  return fake;
}

function text(value: string, matches: [number, number][] = []) {
  return {
    text: value,
    matches: matches.map(([startOffset, endOffset]) => ({ startOffset, endOffset })),
  };
}

function prediction(
  id: string,
  name: string,
  target: FakePlace,
  extra: Partial<PredictionLike> = {},
): SuggestionLike {
  return {
    placePrediction: {
      placeId: id,
      text: text(`${name}, Sample City`),
      mainText: text(name, [[0, 3]]),
      secondaryText: text("Sample City"),
      toPlace: () => target,
      ...extra,
    },
  };
}

type Respond = (
  request: SuggestRequest,
) => Promise<{ readonly suggestions: readonly SuggestionLike[] }>;

/** A fake `places` library: `respond` answers each request, by default with the same suggestions every time. */
function fakeApi(
  suggestions: SuggestionLike[],
  respond: Respond = () => Promise.resolve({ suggestions }),
) {
  const requests: SuggestRequest[] = [];
  const fetchAutocompleteSuggestions = vi.fn<Respond>((request) => {
    requests.push(request);
    return respond(request);
  });
  const api: PlacesApi = {
    AutocompleteSessionToken: FakeToken,
    AutocompleteSuggestion: { fetchAutocompleteSuggestions },
  };
  return { api, requests, fetchAutocompleteSuggestions };
}

function noop(): void {}

function deferred<T>() {
  const handle: { resolve: (value: T) => void } = { resolve: noop };
  const promise = new Promise<T>((resolve) => {
    handle.resolve = resolve;
  });
  return { promise, resolve: (value: T): void => handle.resolve(value) };
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("missing");
  return value;
}

test("planning#336 the request carries the input, the region, the caller's area as Google's restriction and the session token", async () => {
  FakeToken.made = 0;
  const { api, requests } = fakeApi([]);
  const search = createPlaceSearch(api);
  await search.suggest("sam", AREA);
  const [request] = requests;
  expect(request?.input).toBe("sam");
  expect(request?.includedRegionCodes).toEqual(["bd"]);
  expect(REGION_CODES).toEqual(["bd"]);
  expect(request?.locationRestriction).toEqual(AREA);
  expect(request?.sessionToken).toBeInstanceOf(FakeToken);
});

test("planning#358 an area reaching outside Dhaka is refused before any token or request", async () => {
  FakeToken.made = 0;
  const { api, fetchAutocompleteSuggestions } = fakeApi([]);
  const search = createPlaceSearch(api);
  // Synthetic boxes: one wider than the Dhaka area, one far outside it.
  await expect(search.suggest("sam", { ...AREA, north: AREA.north + 1 })).rejects.toThrow(
    "Outside the Dhaka area",
  );
  await expect(search.suggest("sam", { north: 1, south: 0, east: 1, west: 0 })).rejects.toThrow(
    "Outside the Dhaka area",
  );
  expect(fetchAutocompleteSuggestions).not.toHaveBeenCalled();
  expect(FakeToken.made).toBe(0);
});

test("METRO-163 requests of one search share a token; the next search after a selection uses a new one", async () => {
  FakeToken.made = 0;
  const { api, requests } = fakeApi([prediction("p1", "Sample Place A", place(23.8, 90.4))]);
  const search = createPlaceSearch(api);
  const [first] = await search.suggest("sam", AREA);
  await search.suggest("samp", AREA);
  expect(requests[1]?.sessionToken).toBe(requests[0]?.sessionToken);
  expect(FakeToken.made).toBe(1);
  await search.choose(must(first));
  await search.suggest("ban", AREA);
  expect(requests[2]?.sessionToken).not.toBe(requests[0]?.sessionToken);
  expect(FakeToken.made).toBe(2);
});

test("METRO-163 choosing asks for the location only, once, and returns plain numbers", async () => {
  const target = place(23.81, 90.41);
  const { api } = fakeApi([prediction("p1", "Sample Place A", target)]);
  const search = createPlaceSearch(api);
  const [first] = await search.suggest("sam", AREA);
  await expect(search.choose(must(first))).resolves.toEqual({ lat: 23.81, lng: 90.41 });
  expect(target.fetchFields).toHaveBeenCalledExactlyOnceWith({ fields: ["location"] });
  expect(PLACE_FIELDS).toEqual(["location"]);
});

test("METRO-163 a failed or empty fetch still ends the session, and location is read only after the fetch", async () => {
  FakeToken.made = 0;
  const broken = place(0, 0);
  broken.fetchFields.mockRejectedValueOnce(new Error("secret lat=23.8"));
  const { api, requests } = fakeApi([
    prediction("a", "Alpha", broken),
    prediction("b", "Beta", place(0, 0, "null")),
    prediction("c", "Gamma", place(0, 0, "undefined")),
  ]);
  const search = createPlaceSearch(api);
  const [a, b, c] = await search.suggest("alp", AREA);
  await expect(search.choose(must(a))).rejects.toThrow("secret");
  await search.suggest("alp", AREA);
  await expect(search.choose(must(b))).rejects.toThrow("No location");
  await search.suggest("alp", AREA);
  await expect(search.choose(must(c))).rejects.toThrow("No location");
  expect(new Set(requests.map((request) => request.sessionToken)).size).toBe(3);
});

test("METRO-163 a suggestion that was never listed is refused and leaves the open session alone", async () => {
  FakeToken.made = 0;
  const { api, requests } = fakeApi([prediction("p1", "Sample Place A", place(1, 1))]);
  const search = createPlaceSearch(api);
  await search.suggest("sam", AREA);
  await expect(search.choose({ id: "nope", name: "x", detail: "", range: null })).rejects.toThrow(
    "Unknown suggestion",
  );
  await search.suggest("samp", AREA);
  expect(requests[1]?.sessionToken).toBe(requests[0]?.sessionToken);
  expect(FakeToken.made).toBe(1);
});

test("METRO-163 abandoning a search ends its session; its suggestions can still be chosen", async () => {
  FakeToken.made = 0;
  const { api, requests } = fakeApi([prediction("p1", "Sample Place A", place(1, 1))]);
  const search = createPlaceSearch(api);
  const [first] = await search.suggest("sam", AREA);
  search.abandon();
  await search.suggest("sam", AREA);
  expect(requests[1]?.sessionToken).not.toBe(requests[0]?.sessionToken);
  search.abandon();
  await expect(search.choose(must(first))).resolves.toEqual({ lat: 1, lng: 1 });
});

test("METRO-163 choosing a prediction of an earlier session leaves the newer session open", async () => {
  FakeToken.made = 0;
  const { api, requests } = fakeApi([], (request) =>
    Promise.resolve({
      suggestions: [
        prediction(request.input === "one" ? "old" : "new", "Sample Place A", place(1, 1)),
      ],
    }),
  );
  const search = createPlaceSearch(api);
  const [old] = await search.suggest("one", AREA);
  search.abandon();
  await search.suggest("two", AREA);
  await search.choose(must(old));
  // The newer search was not ended by choosing the older prediction: it still has its token.
  await search.suggest("twos", AREA);
  expect(requests[2]?.sessionToken).toBe(requests[1]?.sessionToken);
  expect(requests[1]?.sessionToken).not.toBe(requests[0]?.sessionToken);
});

test("METRO-163 a late answer for older text never removes what a newer answer listed", async () => {
  const first = deferred<{ suggestions: SuggestionLike[] }>();
  const second = deferred<{ suggestions: SuggestionLike[] }>();
  const answers = [first, second];
  const { api } = fakeApi([], () => must(answers.shift()).promise);
  const search = createPlaceSearch(api);
  const older = search.suggest("sam", AREA);
  const newer = search.suggest("samp", AREA);
  second.resolve({ suggestions: [prediction("new", "Sample Place B", place(2, 2))] });
  const [listedNew] = await newer;
  first.resolve({ suggestions: [prediction("old", "Sample Place A", place(1, 1))] });
  const [listedOld] = await older;
  await expect(search.choose(must(listedNew))).resolves.toEqual({ lat: 2, lng: 2 });
  // The late one was also kept (it was listed in the same session), so nothing the rider sees throws.
  expect(listedOld?.id).toBe("old");
});

test("METRO-163 both answers of one session are choosable whatever order they arrive in, and a choice empties the list", async () => {
  const first = deferred<{ suggestions: SuggestionLike[] }>();
  const second = deferred<{ suggestions: SuggestionLike[] }>();
  const answers = [first, second];
  const { api } = fakeApi([], () => must(answers.shift()).promise);
  const search = createPlaceSearch(api);
  const older = search.suggest("sam", AREA);
  const newer = search.suggest("samp", AREA);
  second.resolve({ suggestions: [prediction("new", "Sample Place B", place(2, 2))] });
  const [listedNew] = await newer;
  first.resolve({ suggestions: [prediction("old", "Sample Place A", place(1, 1))] });
  const [listedOld] = await older;
  await expect(search.choose(must(listedOld))).resolves.toEqual({ lat: 1, lng: 1 });
  await expect(search.choose(must(listedNew))).rejects.toThrow("Unknown suggestion");
});

test("METRO-163 an answer that arrives after a choice lists nothing again", async () => {
  const late = deferred<{ suggestions: SuggestionLike[] }>();
  let calls = 0;
  const { api } = fakeApi([], () => {
    calls += 1;
    return calls === 1
      ? Promise.resolve({ suggestions: [prediction("a", "Sample Place A", place(1, 1))] })
      : late.promise;
  });
  const search = createPlaceSearch(api);
  const [chosen] = await search.suggest("sam", AREA);
  const slow = search.suggest("samp", AREA);
  await search.choose(must(chosen));
  late.resolve({ suggestions: [prediction("b", "Sample Place B", place(2, 2))] });
  const [listed] = await slow;
  await expect(search.choose(must(listed))).rejects.toThrow("Unknown suggestion");
});

test("METRO-163 at most four places, skipping duplicates and entries that are not place predictions", async () => {
  const many = Array.from({ length: 7 }, (_, index) =>
    prediction(`p${index}`, `Place ${index}`, place(1, 1)),
  );
  const first = must(many[0]);
  const { api } = fakeApi([{ placePrediction: null }, first, first, ...many.slice(1)]);
  const listed = await createPlaceSearch(api).suggest("pla", AREA);
  expect(listed.map((item) => item.id)).toEqual(["p0", "p1", "p2", "p3"]);
  expect(listed).toHaveLength(MAX_PLACES);
});

test("METRO-163 the name, the detail and the matched range come from Google's own text, with fallbacks", async () => {
  const { api } = fakeApi([
    prediction("p1", "Sample Place A", place(1, 1)),
    prediction("p2", "Sample Place B", place(1, 1), { mainText: null, secondaryText: null }),
    prediction("p3", "Sample Place C", place(1, 1), { mainText: text("Sample Place C") }),
  ]);
  const listed = await createPlaceSearch(api).suggest("sam", AREA);
  expect(listed).toEqual([
    { id: "p1", name: "Sample Place A", detail: "Sample City", range: [0, 3] },
    { id: "p2", name: "Sample Place B, Sample City", detail: "", range: null },
    { id: "p3", name: "Sample Place C", detail: "Sample City", range: null },
  ]);
});

test("METRO-163 a failed request rejects and leaves the session open for the next request", async () => {
  FakeToken.made = 0;
  const { api, fetchAutocompleteSuggestions } = fakeApi([]);
  fetchAutocompleteSuggestions.mockRejectedValueOnce(new Error("quota"));
  const search = createPlaceSearch(api);
  await expect(search.suggest("sam", AREA)).rejects.toThrow("quota");
  await search.suggest("sam", AREA);
  expect(FakeToken.made).toBe(1);
});

test("METRO-163 an unknown suggestion changes nothing: the listed places stay choosable and the session stays open", async () => {
  FakeToken.made = 0;
  const { api, requests } = fakeApi([
    prediction("p1", "Sample Place A", place(1, 1)),
    prediction("p2", "Sample Place B", place(2, 2)),
  ]);
  const search = createPlaceSearch(api);
  await search.suggest("sam", AREA);
  await expect(search.choose({ id: "nope", name: "x", detail: "", range: null })).rejects.toThrow(
    "Unknown suggestion",
  );
  await search.suggest("samp", AREA);
  expect(requests[1]?.sessionToken).toBe(requests[0]?.sessionToken);
  await expect(search.choose({ id: "p2", name: "", detail: "", range: null })).resolves.toEqual({
    lat: 2,
    lng: 2,
  });
});

test("METRO-163 choosing a prediction of an earlier session keeps the newer session's answer in flight", async () => {
  FakeToken.made = 0;
  const inFlight = deferred<{ suggestions: SuggestionLike[] }>();
  const { api, requests } = fakeApi([], (request) =>
    request.input === "two"
      ? inFlight.promise
      : Promise.resolve({ suggestions: [prediction("a", "Sample Place A", place(1, 1))] }),
  );
  const search = createPlaceSearch(api);
  const [first] = await search.suggest("one", AREA);
  search.abandon();
  const newer = search.suggest("two", AREA);
  await search.choose(must(first));
  inFlight.resolve({ suggestions: [prediction("b", "Sample Place B", place(2, 2))] });
  const [listed] = await newer;
  await expect(search.choose(must(listed))).resolves.toEqual({ lat: 2, lng: 2 });
  expect(requests[1]?.sessionToken).not.toBe(requests[0]?.sessionToken);
});

test("METRO-163 a late answer from an ended session does not replace what the open session stored", async () => {
  const late = deferred<{ suggestions: SuggestionLike[] }>();
  const older = place(1, 1);
  const newer = place(9, 9);
  const { api } = fakeApi([], (request) =>
    request.input === "one"
      ? late.promise
      : Promise.resolve({ suggestions: [prediction("x", "Sample Place A", newer)] }),
  );
  const search = createPlaceSearch(api);
  const slow = search.suggest("one", AREA);
  search.abandon();
  await search.suggest("two", AREA);
  late.resolve({ suggestions: [prediction("x", "Sample Place A", older)] });
  await slow;
  await expect(search.choose({ id: "x", name: "", detail: "", range: null })).resolves.toEqual({
    lat: 9,
    lng: 9,
  });
  expect(older.fetchFields).not.toHaveBeenCalled();
});

test("METRO-163 an answer of an earlier session may fill an id the open session never stored", async () => {
  const late = deferred<{ suggestions: SuggestionLike[] }>();
  const { api } = fakeApi([], (request) =>
    request.input === "one"
      ? late.promise
      : Promise.resolve({ suggestions: [prediction("y", "Sample Place B", place(2, 2))] }),
  );
  const search = createPlaceSearch(api);
  const slow = search.suggest("one", AREA);
  search.abandon();
  await search.suggest("two", AREA);
  late.resolve({ suggestions: [prediction("x", "Sample Place A", place(1, 1))] });
  await slow;
  await expect(search.choose({ id: "x", name: "", detail: "", range: null })).resolves.toEqual({
    lat: 1,
    lng: 1,
  });
});

test("METRO-163 only the latest predictions are kept, so memory does not grow with every search", async () => {
  let call = 0;
  const { api } = fakeApi([], () => {
    call += 1;
    return Promise.resolve({
      suggestions: [0, 1, 2, 3].map((index) =>
        prediction(`q${call}-${index}`, `Sample Place ${index}`, place(call, index)),
      ),
    });
  });
  const search = createPlaceSearch(api);
  for (let round = 0; round < 4; round += 1) await search.suggest(`sam${round}`, AREA);
  // 16 listed over four answers: the oldest four are gone, the latest twelve stay choosable.
  await expect(search.choose({ id: "q1-0", name: "", detail: "", range: null })).rejects.toThrow(
    "Unknown suggestion",
  );
  await expect(search.choose({ id: "q2-0", name: "", detail: "", range: null })).resolves.toEqual({
    lat: 2,
    lng: 0,
  });
});
