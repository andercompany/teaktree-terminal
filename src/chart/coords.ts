// Converting between a drawing's time and the chart's bar index ("logical"),
// including times before the first bar or after the last one (drawings can
// stretch into the future). Crypto trades 24/7, so bars are evenly spaced
// and extrapolating by the timeframe length is exact.

/** Bar index (can be fractional or outside the data) for a unix time. */
export function timeToLogical(times: number[], interval: number, t: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (t <= times[0]) return (t - times[0]) / interval;
  if (t >= times[n - 1]) return n - 1 + (t - times[n - 1]) / interval;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid;
    else hi = mid;
  }
  return lo + (t - times[lo]) / (times[hi] - times[lo]);
}

/** Unix time for a bar index; the inverse of timeToLogical. */
export function logicalToTime(times: number[], interval: number, logical: number): number {
  const n = times.length;
  if (n === 0) return 0;
  if (logical <= 0) return times[0] + logical * interval;
  if (logical >= n - 1) return times[n - 1] + (logical - (n - 1)) * interval;
  const i = Math.floor(logical);
  return times[i] + (logical - i) * (times[i + 1] - times[i]);
}

/**
 * Pixel x for a bar index that may fall between bars. lightweight-charts only
 * places whole bars (it returns 0 for 999.5), so a drawing made on 1h and seen
 * on 4h would collapse onto the left edge. Interpolate between the two whole
 * bars around it instead.
 */
export function logicalToX(chartX: (logical: number) => number | null, logical: number): number | null {
  const i = Math.floor(logical);
  const a = chartX(i);
  if (a === null || i === logical) return a;
  const b = chartX(i + 1);
  return b === null ? null : a + (logical - i) * (b - a);
}

export interface Px {
  x: number;
  y: number;
}

/** Distance from point p to the segment a-b, in pixels. */
export function distToSegment(p: Px, a: Px, b: Px): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
