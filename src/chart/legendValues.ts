// Pure helpers for the indicator legend (top-left of each pane): the row
// title and the value under the mouse. No React, no chart: tested alone.

import type { InputSpec, InputValue } from "../indicators/contract";

/**
 * The candle a legend reads: the one under the mouse, or the newest when the
 * mouse is off the chart (time null). A time between candles reads the
 * candle before it. -1 if there are no candles or the time is before the first.
 */
export function valueIndex(times: readonly number[], time: number | null): number {
  if (times.length === 0) return -1;
  if (time === null) return times.length - 1;
  let lo = 0;
  let hi = times.length - 1;
  if (time < times[0]) return -1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid] <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** What the legend shows for a missing value (warm-up candles, a gap). */
export const NO_VALUE = "—";

/** A value with the plot's decimals; null, NaN and ±Infinity show as NO_VALUE. */
export function formatValue(v: number | null | undefined, precision: number): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return NO_VALUE;
  const p = Math.max(0, Math.min(10, Math.round(precision)));
  // -0.00 reads as a sign that isn't there.
  const s = v.toFixed(p);
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

/** The value of one plot at a candle index; out of range = no value. */
export function valueAt(values: readonly (number | null)[], index: number): number | null {
  if (index < 0 || index >= values.length) return null;
  const v = values[index];
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/**
 * "RSI 14 70 30": the indicator's name, then its number and choice settings
 * (the saved value, else the script's default), like TradingView. Colours and
 * on/off switches are left out: they say nothing in a one-line title.
 */
export function legendTitle(name: string, specs: readonly InputSpec[], inputs: Readonly<Record<string, InputValue>>): string {
  const parts = [name.trim() || "Indicator"];
  for (const s of specs) {
    if (s.type !== "number" && s.type !== "choice") continue;
    const v = s.id in inputs ? inputs[s.id] : s.default;
    if (typeof v === "number" ? Number.isFinite(v) : typeof v === "string" && v !== "") parts.push(String(v));
  }
  return parts.join(" ");
}
