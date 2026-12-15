// Pure helpers for drawing indicator results: runner output in, chart data
// out. No chart library calls here, so every rule is testable; the
// IndicatorLayer only hands the results to lightweight-charts.

import type { Marker, Plot, PlotStyle } from "../indicators/contract";
import { DRAWING_COLORS, type DrawingColor } from "../drawings/model";

export type Palette = Record<DrawingColor, string>;

/** A point for a line or histogram series; no `value` = a gap (whitespace). */
export type SeriesPoint = { time: number; value: number } | { time: number };

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB = /^rgba?\(\s*[\d.]+%?\s*,\s*[\d.]+%?\s*,\s*[\d.]+%?\s*(?:,\s*[\d.]+%?\s*)?\)$/i;

/**
 * A script's colour → a colour the chart can paint. teaktree names follow the
 * theme (they look right in dark and light mode); #hex and rgb()/rgba() pass
 * through; anything else (a typo, a CSS name the chart can't read) becomes the
 * default colour rather than breaking the chart.
 */
export function resolveColor(color: string, palette: Palette): string {
  const c = color.trim();
  if (DRAWING_COLORS.includes(c as DrawingColor)) return palette[c as DrawingColor];
  if (HEX.test(c) || RGB.test(c)) return c;
  return palette.default;
}

/** A colour at the given opacity. Only #rrggbb / #rgb change; other forms are returned as they are. */
export function withOpacity(color: string, alpha: number): string {
  let hex = color.trim();
  if (/^#[0-9a-f]{3}$/i.test(hex)) hex = "#" + [...hex.slice(1)].map((ch) => ch + ch).join("");
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return color;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Histogram bars sit behind lines, so they are painted lighter. */
export const HISTOGRAM_OPACITY = 0.6;

export function plotColor(plot: Pick<Plot, "color" | "kind">, palette: Palette, style?: PlotStyle): string {
  const c = style?.color ? palette[style.color] : resolveColor(plot.color, palette);
  return plot.kind === "histogram" ? withOpacity(c, HISTOGRAM_OPACITY) : c;
}

/** A line's width as drawn: the trader's choice, else 2 (the look before line styles existed). */
export const plotWidth = (style?: PlotStyle): 1 | 2 | 3 => style?.width ?? 2;

/**
 * One series point per candle. null, NaN or ±Infinity → a gap, so the series
 * keeps one point per candle and stays lined up with the price. Values past
 * the end of the candles are ignored; missing values are gaps.
 */
export function toSeriesData(times: readonly number[], values: readonly (number | null)[]): SeriesPoint[] {
  const out: SeriesPoint[] = new Array(times.length);
  for (let i = 0; i < times.length; i++) {
    const v = values[i];
    out[i] = typeof v === "number" && Number.isFinite(v) ? { time: times[i], value: v } : { time: times[i] };
  }
  return out;
}

export interface ChartMarker {
  time: number;
  position: "aboveBar" | "belowBar";
  shape: Marker["shape"];
  color: string;
  text?: string;
}

/**
 * Markers from every visible indicator → one list for the main series:
 * only times that are real candles, sorted by time (the chart needs that),
 * colours resolved for the theme.
 */
export function toChartMarkers(lists: readonly (readonly Marker[])[], times: readonly number[], palette: Palette): ChartMarker[] {
  const known = new Set(times);
  const out: ChartMarker[] = [];
  for (const list of lists) {
    for (const m of list) {
      if (!known.has(m.time)) continue;
      const cm: ChartMarker = {
        time: m.time,
        position: m.position === "below" ? "belowBar" : "aboveBar",
        shape: m.shape,
        color: resolveColor(m.color, palette),
      };
      if (m.text) cm.text = m.text;
      out.push(cm);
    }
  }
  // Stable sort: markers on the same candle keep the order the scripts made them in.
  return out.sort((a, b) => a.time - b.time);
}

/**
 * The shape of a result: which plots exist, their kind and pane. If it is the
 * same as last time, the chart series are reused and only their data changes;
 * if not (e.g. an input turned a line off), the indicator's series are rebuilt.
 */
export function plotsSignature(plots: readonly Pick<Plot, "id" | "kind" | "pane">[]): string {
  return plots.map((p) => `${p.id}\u0001${p.kind}\u0001${p.pane}`).join("\u0002");
}

/**
 * How little of a series has to change between two candle lists:
 * - "last":   same candles, the newest one changed (a live tick)
 * - "append": one new candle on the end (a candle closed)
 * - "full":   anything else (first draw, older history loaded, a gap)
 * Candle lists are sorted by time, so comparing the ends is enough.
 */
export function updatePlan(prev: readonly number[], next: readonly number[]): "last" | "append" | "full" {
  if (prev.length === 0 || next.length === 0 || prev[0] !== next[0]) return "full";
  if (next.length === prev.length && next[next.length - 1] === prev[prev.length - 1]) return "last";
  if (next.length === prev.length + 1 && next[next.length - 2] === prev[prev.length - 1]) return "append";
  return "full";
}

/**
 * Decimals for an indicator pane's scale: enough to show about four
 * significant digits of the largest value (RSI 2, MACD on a 0.0001 coin 7),
 * between 2 and 10.
 */
export function autoPrecision(plots: readonly Pick<Plot, "values">[]): number {
  let max = 0;
  for (const p of plots) for (const v of p.values) if (typeof v === "number" && Number.isFinite(v)) max = Math.max(max, Math.abs(v));
  if (max === 0) return 2;
  return Math.max(2, Math.min(10, 3 - Math.floor(Math.log10(max))));
}

/** Height of an indicator pane relative to the price pane (stretch factor 1). */
export const OWN_PANE_STRETCH = 0.35;
