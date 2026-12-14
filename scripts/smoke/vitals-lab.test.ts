import {
  THROTTLED_RUNS,
  bytesPerSecond,
  cumulativeLayoutShift,
  describeThrottledLcp,
  describeVitals,
  evaluateThrottledLcp,
  evaluateVitals,
  median,
  type LayoutShift,
} from "./vitals-lab.ts";

/** THROTTLED_RUNS loads, each with the same LCP. */
const runs = (value: number) => Array.from({ length: THROTTLED_RUNS }, () => value);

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

test("planning#244 a throttled median at the limit passes; above it, a missing LCP or too few loads fail", () => {
  expect(evaluateThrottledLcp(runs(2500)).problems).toEqual([]);
  // One slow load does not decide it; the median does.
  expect(evaluateThrottledLcp([...runs(1800).slice(1), 9000]).median).toBe(1800);
  expect(evaluateThrottledLcp(runs(2500.6)).problems).toEqual([
    "throttled LCP median 2501 ms exceeds 2500 ms",
  ]);
  expect(evaluateThrottledLcp([...runs(1800).slice(1), null]).problems).toEqual([
    "throttled LCP: a load reported no largest-contentful-paint",
  ]);
  expect(evaluateThrottledLcp(runs(1800).slice(1)).problems).toEqual([
    `throttled LCP: ${THROTTLED_RUNS - 1} of ${THROTTLED_RUNS} loads ran`,
  ]);
});

test("planning#244 the throttled log line is stable", () => {
  expect(
    describeThrottledLcp(evaluateThrottledLcp([1700.4, 1650, 1690, 1600, 1720, 1660, 1640])),
  ).toBe(
    "web-vitals-lab slow-4g LCP median=1660ms (limit 2500ms) runs=[1700,1650,1690,1600,1720,1660,1640]",
  );
  expect(describeThrottledLcp(evaluateThrottledLcp([null]))).toBe(
    "web-vitals-lab slow-4g LCP median=none (limit 2500ms) runs=[none]",
  );
});
