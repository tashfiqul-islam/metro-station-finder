import {
  LCP_LIMIT_MS,
  SLOW_4G,
  THROTTLED_RUNS,
  THROTTLED_TRIPWIRE_MS,
  bytesPerSecond,
  cumulativeLayoutShift,
  describeThrottledLcp,
  describeVitals,
  evaluateThrottledLcp,
  evaluateVitals,
  median,
  type LayoutShift,
  type ThrottledLoad,
} from "./vitals-lab.ts";

/** One throttled load. */
const load = (lcp: number | null, cls = 0): ThrottledLoad => ({ lcp, cls });
/** THROTTLED_RUNS loads, each with the same LCP and no shift. */
const runs = (value: number) => Array.from({ length: THROTTLED_RUNS }, () => load(value));

const shift = (startTime: number, value: number, hadRecentInput = false): LayoutShift => ({
  startTime,
  value,
  hadRecentInput,
});

test("CLS is the largest session window: input shifts ignored, 1 s gaps and 5 s caps split windows", () => {
  expect(cumulativeLayoutShift([])).toBe(0);
  expect(cumulativeLayoutShift([shift(10, 0.5, true), shift(20, 0.02)])).toBeCloseTo(0.02, 10);
  expect(
    cumulativeLayoutShift([shift(100, 0.06), shift(1100, 0.05), shift(1200, 0.02)]),
  ).toBeCloseTo(0.07, 10);
  const steady = Array.from({ length: 8 }, (_, index) => shift(index * 900, 0.03));
  // Shifts at 0 to 4500 ms share the first window (6 x 0.03); the 5400 ms shift starts a new one.
  expect(cumulativeLayoutShift(steady)).toBeCloseTo(0.18, 10);
});

test("values at the web.dev limits pass; over them, or a missing LCP, fail", () => {
  expect(evaluateVitals({ lcp: 2500, shifts: [shift(5, 0.1)] }).problems).toEqual([]);
  expect(evaluateVitals({ lcp: 3100.4, shifts: [shift(5, 0.11)] }).problems).toEqual([
    "LCP 3100 ms exceeds 2500 ms",
    "CLS 0.1100 exceeds 0.1",
  ]);
  expect(evaluateVitals({ lcp: null, shifts: [] }).problems).toEqual([
    "LCP: the browser reported no largest-contentful-paint",
  ]);
});

test("the log line is stable", () => {
  expect(describeVitals(evaluateVitals({ lcp: 812.6, shifts: [shift(1, 0.0123)] }))).toBe(
    "web-vitals-lab LCP=813ms (limit 2500ms) CLS=0.0123 (limit 0.1)",
  );
  expect(describeVitals(evaluateVitals({ lcp: null, shifts: [] }))).toBe(
    "web-vitals-lab LCP=none (limit 2500ms) CLS=0.0000 (limit 0.1)",
  );
});

test("planning#244 the median is the middle value, or the mean of the two middle values", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 3, 2])).toBe(2.5);
  expect(() => median([])).toThrow("median of no values");
  expect(bytesPerSecond(1638.4)).toBeCloseTo(209_715.2, 6);
});

test("planning#244 a throttled median at the tripwire passes; above it, a shifting load, a missing LCP or too few loads fail", () => {
  const at = runs(THROTTLED_TRIPWIRE_MS);
  expect(evaluateThrottledLcp(at).problems).toEqual([]);
  // One slow load does not decide it; the median does.
  expect(evaluateThrottledLcp([...runs(2300).slice(1), load(9000)]).median).toBe(2300);
  expect(evaluateThrottledLcp(runs(THROTTLED_TRIPWIRE_MS + 0.6)).problems).toEqual([
    `throttled LCP median ${THROTTLED_TRIPWIRE_MS + 1} ms exceeds the ${THROTTLED_TRIPWIRE_MS} ms tripwire`,
  ]);
  expect(evaluateThrottledLcp([...runs(2300).slice(1), load(2300, 0.12)]).problems).toEqual([
    "throttled CLS 0.1200 exceeds 0.1",
  ]);
  expect(evaluateThrottledLcp([...runs(2300).slice(1), load(2300, 0.1)]).problems).toEqual([]);
  expect(evaluateThrottledLcp([...runs(2300).slice(1), load(null)]).problems).toEqual([
    "throttled LCP: a load reported no largest-contentful-paint",
  ]);
  expect(evaluateThrottledLcp(runs(2300).slice(1)).problems).toEqual([
    `throttled LCP: ${THROTTLED_RUNS - 1} of ${THROTTLED_RUNS} loads ran`,
  ]);
});

test("planning#244 the tripwire is the 2,500 ms target itself (ADR-0037), and the preset is Lighthouse's DevTools Slow 4G", () => {
  expect(THROTTLED_TRIPWIRE_MS).toBe(LCP_LIMIT_MS);
  // The hosted median after prerendering (1,956 ms, ADR-0037) passes; the base before it (3,256 ms) must fail.
  expect(evaluateThrottledLcp(runs(1956)).problems).toEqual([]);
  expect(evaluateThrottledLcp(runs(3256)).problems).not.toEqual([]);
  // A return to the ungrouped first path (4,704 ms median at ADR-0036's head) must fail it.
  expect(evaluateThrottledLcp(runs(4704)).problems).not.toEqual([]);
  expect(SLOW_4G).toEqual({
    latencyMs: 562.5,
    downloadKbps: 1474.56,
    uploadKbps: 675,
    cpuSlowdown: 4,
  });
});

test("planning#244 the throttled log line is stable", () => {
  const loads = [4700.4, 4650, 4690, 4600, 4720, 4660, 4640].map((lcp) => load(lcp));
  expect(describeThrottledLcp(evaluateThrottledLcp(loads))).toBe(
    `web-vitals-lab slow-4g LCP median=4660ms (tripwire ${THROTTLED_TRIPWIRE_MS}ms, target 2500ms) runs=[4700,4650,4690,4600,4720,4660,4640] max CLS=0.0000`,
  );
  expect(describeThrottledLcp(evaluateThrottledLcp([load(null, 0.0123)]))).toBe(
    `web-vitals-lab slow-4g LCP median=none (tripwire ${THROTTLED_TRIPWIRE_MS}ms, target 2500ms) runs=[none] max CLS=0.0123`,
  );
});
