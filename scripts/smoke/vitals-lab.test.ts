import {
  cumulativeLayoutShift,
  describeVitals,
  evaluateVitals,
  type LayoutShift,
} from "./vitals-lab.ts";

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
