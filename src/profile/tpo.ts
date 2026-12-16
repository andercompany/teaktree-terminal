// Market profile (TPO): for each UTC day, one letter per half hour (A, B ...
// Z, then a ... v), written in every price row that half hour traded in. The
// row with the most letters is the point of control; the value area holds 70%
// of the letters; the initial balance is the range of the first hour (A and B).
//
// Candles of 30 minutes or shorter, in any order. A half hour given by several
// candles (two 15m, or 15m and 1m together) uses their combined range, so the
// same half hour can arrive from two sources without counting twice.

import { timeframeSeconds, type Candle, type Timeframe } from "../data/source";
import { pocAndValueArea, rowIndex, rowPrice } from "./profile";

export interface TpoRow {
  /** The row's lower edge. */
  price: number;
  /** The half hours that traded in this row, in time order, e.g. "ABDE". */
  letters: string;
}

export interface TpoSession {
  /** UTC midnight that starts the day, unix seconds. */
  start: number;
  /** Every row from the day's low to its high, lowest first; a row nobody traded in has "". */
  rows: TpoRow[];
  /** Middle of the row with the most letters. */
  poc: number;
  /** Top and bottom edge of the value area (70% of the letters). */
  vah: number;
  val: number;
  /** Initial balance: the high and low of the first two half hours. */
  ibHigh: number;
  ibLow: number;
}

export const TPO_PERIOD = 1800;
const DAY = 86_400;
const VALUE_AREA = 0.7;

/** The chart is drawn with a market profile only up to 1h candles; on 4h a day is too narrow for its letters. */
export const marketProfileFits = (tf: Timeframe) => timeframeSeconds(tf) <= 3600;

/** Period 0 → "A", 25 → "Z", 26 → "a", 47 → "v". */
const letter = (period: number) => String.fromCharCode(period < 26 ? 65 + period : 97 + period - 26);

interface Range {
  low: number;
  high: number;
}

/**
 * One session per UTC day, oldest first. A day whose first half hour is
 * missing (the start of the loaded history) is left out: its profile would be wrong.
 */
export function tpoSessions(candles: readonly Candle[], rowSize: number): TpoSession[] {
  const days = new Map<number, Map<number, Range>>();
  for (const c of candles) {
    const start = c.time - (c.time % DAY);
    const period = Math.floor((c.time - start) / TPO_PERIOD);
    let periods = days.get(start);
    if (!periods) days.set(start, (periods = new Map()));
    const r = periods.get(period);
    if (r) {
      r.low = Math.min(r.low, c.low);
      r.high = Math.max(r.high, c.high);
    } else periods.set(period, { low: c.low, high: c.high });
  }
  return [...days]
    .filter(([, periods]) => periods.has(0))
    .sort(([a], [b]) => a - b)
    .map(([start, periods]) => session(start, periods, rowSize));
}

function session(start: number, periods: Map<number, Range>, rowSize: number): TpoSession {
  const ordered = [...periods].sort(([a], [b]) => a - b);
  let first = Infinity;
  let last = -Infinity;
  for (const [, r] of ordered) {
    first = Math.min(first, rowIndex(r.low, rowSize));
    last = Math.max(last, rowIndex(r.high, rowSize));
  }
  const letters = new Array<string>(last - first + 1).fill("");
  for (const [p, r] of ordered) {
    const l = letter(p);
    for (let k = rowIndex(r.low, rowSize); k <= rowIndex(r.high, rowSize); k++) letters[k - first] += l;
  }
  const { poc, lo, hi } = pocAndValueArea(
    letters.map((s) => s.length),
    VALUE_AREA,
  );
  const ib = [periods.get(0), periods.get(1)].filter((r): r is Range => r !== undefined);
  return {
    start,
    rows: letters.map((s, i) => ({ price: rowPrice(first + i, rowSize), letters: s })),
    poc: rowPrice(first + poc + 0.5, rowSize),
    val: rowPrice(first + lo, rowSize),
    vah: rowPrice(first + hi + 1, rowSize),
    ibHigh: Math.max(...ib.map((r) => r.high)),
    ibLow: Math.min(...ib.map((r) => r.low)),
  };
}
