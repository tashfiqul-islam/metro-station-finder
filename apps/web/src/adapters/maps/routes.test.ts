import { expect, test, vi } from "vitest";

import { createRouteService } from "./routes";
import type { RouteApi, RouteResponse } from "./routes";

const origin = { lat: 23.8, lng: 90.4 };
const destination = { lat: 23.7, lng: 90.41 };
/** Google's `LatLngAltitude`s: `lat` and `lng` are getters, and there is an altitude the app drops. */
const path = [origin, destination].map(({ lat, lng }) => ({
  get lat() {
    return lat;
  },
  get lng() {
    return lng;
  },
  altitude: 0,
}));

function fakeApi(result: RouteResponse) {
  const calls = vi.fn<RouteApi["computeRoutes"]>(() => Promise.resolve(result));
  return { api: { computeRoutes: calls }, calls };
}

test("planning#345 asks for WALKING with only distance, duration and path, and returns plain values", async () => {
  const { api, calls } = fakeApi({
    routes: [{ distanceMeters: 1234, durationMillis: 900_400, path }],
  });
  const route = await createRouteService(api).walk(origin, destination);
  expect(route).toEqual({ distance: 1234, durationSeconds: 900, path: [origin, destination] });
  // Plain objects: nothing Google-shaped (no getter, no altitude) leaves the adapter.
  expect(route.path.map((point) => Object.keys(point))).toEqual([
    ["lat", "lng"],
    ["lat", "lng"],
  ]);
  expect(calls).toHaveBeenCalledTimes(1);
  expect(calls).toHaveBeenCalledWith({
    origin,
    destination,
    travelMode: "WALKING",
    fields: ["distanceMeters", "durationMillis", "path"],
  });
});

test("planning#358 a route with an end outside Dhaka is refused before any request, whatever the order", async () => {
  const { api, calls } = fakeApi({ routes: [{ distanceMeters: 10, durationMillis: 1000, path }] });
  const service = createRouteService(api);
  // Synthetic points: the open Atlantic, and an invalid (NaN) point, are both outside the area.
  const offshore = { lat: 0, lng: -30 };
  const invalid = { lat: Number.NaN, lng: 90.4 };
  await expect(service.walk(offshore, destination)).rejects.toThrow("Outside the Dhaka area");
  await expect(service.walk(origin, offshore)).rejects.toThrow("Outside the Dhaka area");
  await expect(service.walk(invalid, destination)).rejects.toThrow("Outside the Dhaka area");
  expect(calls).not.toHaveBeenCalled();
  // A refusal is not cached: a pair inside the area still asks once.
  await service.walk(origin, destination);
  expect(calls).toHaveBeenCalledTimes(1);
});

test("METRO-88 one request per pair: repeats and StrictMode re-runs share the result", async () => {
  const { api, calls } = fakeApi({ routes: [{ distanceMeters: 10, durationMillis: 1000, path }] });
  const first = createRouteService(api);
  const second = createRouteService(api);
  const [a, b, c] = await Promise.all([
    first.walk(origin, destination),
    first.walk(origin, destination),
    second.walk(origin, destination),
  ]);
  expect(a).toBe(b);
  expect(b).toBe(c);
  expect(calls).toHaveBeenCalledTimes(1);
  await first.walk(destination, origin);
  expect(calls).toHaveBeenCalledTimes(2);
});

test("METRO-88 a repeated position fix in the same rounding cell reuses the route; a farther one asks again", async () => {
  const { api, calls } = fakeApi({ routes: [{ distanceMeters: 10, durationMillis: 1000, path }] });
  const service = createRouteService(api);
  await service.walk(origin, destination);
  // Each "Use my location" press returns a slightly different fix (here 0.00002 degrees, about 2 m).
  await service.walk({ lat: origin.lat + 0.00002, lng: origin.lng - 0.00002 }, destination);
  expect(calls).toHaveBeenCalledTimes(1);
  await service.walk({ lat: origin.lat + 0.001, lng: origin.lng }, destination);
  expect(calls).toHaveBeenCalledTimes(2);
  await service.walk(origin, { lat: destination.lat, lng: destination.lng + 0.001 });
  expect(calls).toHaveBeenCalledTimes(3);
});

test("METRO-88 an empty or incomplete result is a failure with no usable message", async () => {
  for (const result of [
    { routes: [] },
    { routes: undefined },
    { routes: [{ distanceMeters: 5 }] },
    { routes: [{ durationMillis: 5 }] },
    { routes: [{ distanceMeters: 5, durationMillis: 5 }] },
    { routes: [{ distanceMeters: 5, durationMillis: 5, path: path.slice(0, 1) }] },
  ]) {
    const { api } = fakeApi(result);
    await expect(createRouteService(api).walk(origin, destination)).rejects.toThrow("No route");
  }
});

test("METRO-88 a rejected request is not cached and not retried by itself", async () => {
  const calls = vi
    .fn<RouteApi["computeRoutes"]>()
    .mockRejectedValueOnce(new Error("secret https://example.test?lat=23.8"))
    .mockResolvedValueOnce({ routes: [{ distanceMeters: 7, durationMillis: 7000, path }] });
  const service = createRouteService({ computeRoutes: calls });
  await expect(service.walk(origin, destination)).rejects.toThrow("secret");
  expect(calls).toHaveBeenCalledTimes(1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await expect(service.walk(origin, destination)).resolves.toEqual({
    distance: 7,
    durationSeconds: 7,
    path: [origin, destination],
  });
  expect(calls).toHaveBeenCalledTimes(2);
});

test("METRO-88 a negative distance from the provider is a failure, not a value", async () => {
  const { api } = fakeApi({ routes: [{ distanceMeters: -1, durationMillis: 1000, path }] });
  await expect(createRouteService(api).walk(origin, destination)).rejects.toThrow(
    "Walking distance must be",
  );
});

test("planning#355 a car route asks DRIVING without traffic, the same three fields, cached apart from the walk", async () => {
  const { api, calls } = fakeApi({
    routes: [{ distanceMeters: 2600, durationMillis: 360_000, path }],
  });
  const service = createRouteService(api);
  await service.walk(origin, destination);
  const car = await service.drive(origin, destination);
  await service.drive(origin, destination);
  expect(car).toEqual({ distance: 2600, durationSeconds: 360, path: [origin, destination] });
  expect(calls).toHaveBeenCalledTimes(2);
  // Essentials only: TRAFFIC_UNAWARE, no traffic model, no extra computations, no other field.
  expect(calls).toHaveBeenLastCalledWith({
    origin,
    destination,
    travelMode: "DRIVING",
    routingPreference: "TRAFFIC_UNAWARE",
    fields: ["distanceMeters", "durationMillis", "path"],
  });
});

test("planning#355 a car route with an end outside Dhaka is refused before any request", async () => {
  const { api, calls } = fakeApi({ routes: [{ distanceMeters: 10, durationMillis: 1000, path }] });
  const service = createRouteService(api);
  // Synthetic: the open Atlantic.
  const offshore = { lat: 0, lng: -30 };
  await expect(service.drive(offshore, destination)).rejects.toThrow("Outside the Dhaka area");
  await expect(service.drive(origin, offshore)).rejects.toThrow("Outside the Dhaka area");
  expect(calls).not.toHaveBeenCalled();
});
