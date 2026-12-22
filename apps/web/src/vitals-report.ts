import type { WebVitalPayload } from "@metro/contracts";
import type { Metric } from "web-vitals";

/**
 * The sending half of the real-user Core Web Vitals (LCP, INP, CLS; METRO-44, ADR-0019): its own lazy chunk,
 * loaded beside the web-vitals library once the page is idle (planning#185, ADR-0035), so the first visit carries
 * none of it. Each metric becomes a five-field payload sent to the fixed same-origin path below. This module never
 * reads `window.location`, `document.referrer`, a query string or a position: the library's `navigationURL`,
 * `entries` and `delta` are dropped by `toPayload`, which copies the five contract fields and nothing else. The
 * contract is imported as a type only (no valibot in the browser bundle); the Worker validates every beacon, and
 * the tests check the built payload against the contract schema.
 */
export const VITALS_PATH = "/api/vitals";

function isSupported(metric: Metric): metric is Metric & {
  name: WebVitalPayload["name"];
  navigationType: WebVitalPayload["navigationType"];
} {
  return (
    (metric.name === "CLS" || metric.name === "INP" || metric.name === "LCP") &&
    metric.navigationType !== "soft-navigation"
  );
}

/** The one place a metric is turned into a payload. Undefined for a metric the contract does not carry. */
export function toPayload(metric: Metric): WebVitalPayload | undefined {
  if (!isSupported(metric)) return undefined;
  return {
    name: metric.name,
    value: metric.value,
    rating: metric.rating,
    navigationType: metric.navigationType,
    id: metric.id,
  };
}

export type Send = (payload: WebVitalPayload) => void;

/**
 * A keepalive fetch survives page unload like sendBeacon, and unlike sendBeacon it can drop the Referer:
 * a same-origin request would otherwise carry the full page URL, query string included, to the Worker
 * (measured in Chromium, METRO-44 e2e). The failure is not reported anywhere: a lost sample is
 * acceptable and nothing may be logged.
 */
export const sendVital: Send = (payload) => {
  // No connection: the sample is dropped rather than queued or retried (METRO-106, ADR-0024).
  if (!navigator.onLine) return;
  fetch(VITALS_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
    credentials: "omit",
    referrerPolicy: "no-referrer",
  }).catch(() => null);
};

/** What the observers call for each metric: a contract payload is sent, anything else is dropped. */
export const reporter =
  (send: Send = sendVital) =>
  (metric: Metric): void => {
    const payload = toPayload(metric);
    if (payload !== undefined) send(payload);
  };
