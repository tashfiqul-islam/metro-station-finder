/**
 * Pure rules of the lab web-vitals check (METRO-44 part C). The browser side lives in
 * `e2e/web-vitals-lab.e2e.ts`; everything that decides pass or fail is here so Bun proves it at 100 percent.
 */

/** Core Web Vitals "good" thresholds, assessed at the 75th percentile of page loads (web.dev/articles/vitals). */
export const LCP_LIMIT_MS = 2500;
export const CLS_LIMIT = 0.1;

/** One `layout-shift` entry as the page records it. */
export interface LayoutShift {
  readonly startTime: number;
  readonly value: number;
  readonly hadRecentInput: boolean;
}

export interface VitalsMeasurement {
  /** `startTime` of the last `largest-contentful-paint` entry, or null when the browser reported none. */
  readonly lcp: number | null;
  readonly shifts: readonly LayoutShift[];
}

/**
 * Cumulative Layout Shift as web.dev defines it: shifts with recent input are ignored, the rest are grouped
 * into session windows (a window ends after a 1 s gap between shifts or at 5 s total), and the score is the
 * largest window sum.
 */
export function cumulativeLayoutShift(shifts: readonly LayoutShift[]): number {
  let best = 0;
  let sum = 0;
  let windowStart = 0;
  let previous = 0;
  let open = false;
  for (const shift of shifts.filter((entry) => !entry.hadRecentInput)) {
    if (open && shift.startTime - previous < 1000 && shift.startTime - windowStart < 5000) {
      sum += shift.value;
    } else {
      sum = shift.value;
      windowStart = shift.startTime;
      open = true;
    }
    previous = shift.startTime;
    best = Math.max(best, sum);
  }
  return best;
}

export interface VitalsVerdict {
  readonly lcp: number | null;
  readonly cls: number;
  /** Empty when both vitals are within the limits. */
  readonly problems: string[];
}

/** A missing LCP fails: a browser or page that reports nothing must not read as a pass. */
export function evaluateVitals(measurement: VitalsMeasurement): VitalsVerdict {
  const cls = cumulativeLayoutShift(measurement.shifts);
  const problems: string[] = [];
  if (measurement.lcp === null)
    problems.push("LCP: the browser reported no largest-contentful-paint");
  else if (measurement.lcp > LCP_LIMIT_MS)
    problems.push(`LCP ${measurement.lcp.toFixed(0)} ms exceeds ${LCP_LIMIT_MS} ms`);
  if (cls > CLS_LIMIT) problems.push(`CLS ${cls.toFixed(4)} exceeds ${CLS_LIMIT}`);
  return { lcp: measurement.lcp, cls, problems };
}

/** One stable, greppable line for the CI log. */
export function describeVitals(verdict: VitalsVerdict): string {
  const lcp = verdict.lcp === null ? "none" : `${verdict.lcp.toFixed(0)}ms`;
  return `web-vitals-lab LCP=${lcp} (limit ${LCP_LIMIT_MS}ms) CLS=${verdict.cls.toFixed(4)} (limit ${CLS_LIMIT})`;
}

/**
 * The throttled LCP check (planning#244, ADR-0036). Lighthouse's mobile Slow 4G preset for request-level throttling
 * over the Chrome DevTools Protocol, its "DevTools throttling" row (Lighthouse `docs/throttling.md`): 562.5 ms request
 * latency, 1,474.56 Kbps down, 675 Kbps up and a 4x CPU slowdown. The 150 ms / 1,638.4 Kbps figures are the simulated
 * (Lantern) preset and understate the delay when applied through CDP. Loads are cold, at a 412 px phone viewport, of
 * the built app served gzip-encoded as the production edge serves it. The verdict is the median of `THROTTLED_RUNS`
 * loads, so one slow load on a busy runner does not decide it.
 */
export const SLOW_4G = {
  latencyMs: 562.5,
  downloadKbps: 1474.56,
  uploadKbps: 675,
  cpuSlowdown: 4,
} as const;
export const THROTTLED_RUNS = 7;

/**
 * A regression tripwire, not the target: the 2,500 ms target is not met on this preset yet (planning#244 stays open).
 * The highest of three hosted CI medians after the planning#244 chunk groups (3,184, 3,256 and 3,216 ms; ADR-0036
 * amendment), 3,256 ms, plus 10 percent, rounded up to the next 10 ms. It was 5,180 ms (4,704 ms plus 10 percent) before the home screen's
 * chunks were merged. Lower it as LCP improves; raise it only through an ADR (ADR-0035).
 */
export const THROTTLED_TRIPWIRE_MS = 3590;

/** Kilobits per second as the bytes per second `Network.emulateNetworkConditions` takes. */
export const bytesPerSecond = (kbps: number): number => (kbps * 1024) / 8;

/** The middle value; the mean of the two middle values for an even count. */
export function median(values: readonly number[]): number {
  if (values.length === 0) throw new Error("median of no values");
  const sorted = [...values];
  sorted.sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? Number.NaN;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? Number.NaN) + upper) / 2;
}

/** One throttled load: its LCP (null when none was reported) and its CLS. */
export interface ThrottledLoad {
  readonly lcp: number | null;
  readonly cls: number;
}

export interface ThrottledVerdict {
  /** Null when a load reported no LCP. */
  readonly median: number | null;
  readonly loads: readonly ThrottledLoad[];
  /** Empty when the median is within the tripwire and every load's CLS within 0.1. */
  readonly problems: string[];
}

/**
 * A load without an LCP, or too few loads, fails: a page that reports nothing must not read as a pass. Any load whose
 * CLS exceeds 0.1 fails too: the first screen must not shift as it replaces the pending box.
 */
export function evaluateThrottledLcp(loads: readonly ThrottledLoad[]): ThrottledVerdict {
  const measured = loads.flatMap(({ lcp }) => (lcp === null ? [] : [lcp]));
  if (loads.length < THROTTLED_RUNS)
    return {
      median: null,
      loads,
      problems: [`throttled LCP: ${loads.length} of ${THROTTLED_RUNS} loads ran`],
    };
  if (measured.length < loads.length)
    return {
      median: null,
      loads,
      problems: ["throttled LCP: a load reported no largest-contentful-paint"],
    };
  const middle = median(measured);
  const problems = [
    ...(middle > THROTTLED_TRIPWIRE_MS
      ? [
          `throttled LCP median ${middle.toFixed(0)} ms exceeds the ${THROTTLED_TRIPWIRE_MS} ms tripwire`,
        ]
      : []),
    ...loads
      .filter(({ cls }) => cls > CLS_LIMIT)
      .map(({ cls }) => `throttled CLS ${cls.toFixed(4)} exceeds ${CLS_LIMIT}`),
  ];
  return { median: middle, loads, problems };
}

/** One stable, greppable line for the CI log. */
export function describeThrottledLcp(verdict: ThrottledVerdict): string {
  const middle = verdict.median === null ? "none" : `${verdict.median.toFixed(0)}ms`;
  const runs = verdict.loads.map(({ lcp }) => (lcp === null ? "none" : lcp.toFixed(0))).join(",");
  const cls = Math.max(0, ...verdict.loads.map((load) => load.cls)).toFixed(4);
  return `web-vitals-lab slow-4g LCP median=${middle} (tripwire ${THROTTLED_TRIPWIRE_MS}ms, target ${LCP_LIMIT_MS}ms) runs=[${runs}] max CLS=${cls}`;
}
