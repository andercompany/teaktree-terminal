// Volume profile: how much volume traded at each price over a set of candles.
// Candles only say how much traded between their low and high, not where, so
// each candle's volume is spread evenly over the rows its range touches. That
// is an estimate; a profile from individual trades would be exact.
//
// Price rows are fixed steps of `rowSize` from 0: row k covers
// [k × rowSize, (k + 1) × rowSize). The same rows and value-area rule serve the
// market profile (tpo.ts), which counts letters instead of volume.

import type { Candle } from "../data/source";

/** One price row. price = the row's lower edge. */
export interface ProfileRow {
  price: number;
  volume: number;
}

export interface Profile {
  rowSize: number;
  /** Every row from the lowest low to the highest high, lowest first; rows with no volume included. */
  rows: ProfileRow[];
  /** Point of control: the middle of the row with the most volume. */
  poc: number;
  /** Top edge of the value area. */
  vah: number;
  /** Bottom edge of the value area. */
  val: number;
  total: number;
}

/** The row a price falls in. The nudge keeps 0.3 / 0.1 (= 2.9999999999999996) in row 3. */
export const rowIndex = (price: number, rowSize: number) => Math.floor(price / rowSize + 1e-7);

/** Row k's lower edge, without floating-point dust. */
export const rowPrice = (k: number, rowSize: number) => Number((k * rowSize).toPrecision(12));

/**
 * The busiest row and the value area around it, as row indexes.
 * POC: the highest count; a tie goes to the row nearest the middle, then the lower one.
 * Value area: from the POC, add the larger of the next row above and below
 * (above on a tie) until `share` of the total is inside.
 */
export function pocAndValueArea(counts: ArrayLike<number>, share: number): { poc: number; lo: number; hi: number } {
  const n = counts.length;
  const middle = (n - 1) / 2;
  let poc = 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    total += counts[i];
    const better = counts[i] > counts[poc] || (counts[i] === counts[poc] && Math.abs(i - middle) < Math.abs(poc - middle));
    if (better) poc = i;
  }
  const target = share * total - 1e-9 * total;
  let lo = poc;
  let hi = poc;
  let inside = counts[poc];
  while (inside < target && (lo > 0 || hi < n - 1)) {
    const above = hi < n - 1 ? counts[hi + 1] : -1;
    const below = lo > 0 ? counts[lo - 1] : -1;
    if (above >= below) inside += counts[++hi];
    else inside += counts[--lo];
  }
  return { poc, lo, hi };
}

/** Volume per row for the candles; null when there is no volume to show. */
export function volumeProfile(candles: readonly Candle[], rowSize: number, valueArea = 0.7): Profile | null {
  if (candles.length === 0) return null;
  let first = Infinity;
  let last = -Infinity;
  for (const c of candles) {
    first = Math.min(first, rowIndex(c.low, rowSize));
    last = Math.max(last, rowIndex(c.high, rowSize));
  }
  const volume = new Float64Array(last - first + 1);
  let total = 0;
  for (const c of candles) {
    const a = rowIndex(c.low, rowSize) - first;
    const b = rowIndex(c.high, rowSize) - first;
    const each = c.volume / (b - a + 1);
    for (let i = a; i <= b; i++) volume[i] += each;
    total += c.volume;
  }
  return fromRows(volume, first, rowSize, total, valueArea);
}

/** Trades as parallel arrays: price and base quantity of trade i. */
export interface TradeColumns {
  price: ArrayLike<number>;
  qty: ArrayLike<number>;
  /** How many of the entries are filled. */
  n: number;
}

/**
 * Exact volume per row from individual trades: each trade's whole quantity
 * goes in the row of its price. `keep(i)` picks the trades to count, so pages
 * can be passed whole and cut to the time on screen.
 */
export function volumeProfileFromTrades(
  pages: readonly TradeColumns[],
  rowSize: number,
  keep: (page: number, i: number) => boolean = () => true,
  valueArea = 0.7,
): Profile | null {
  let first = Infinity;
  let last = -Infinity;
  pages.forEach((p, pi) => {
    for (let i = 0; i < p.n; i++) {
      if (!keep(pi, i)) continue;
      const k = rowIndex(p.price[i], rowSize);
      if (k < first) first = k;
      if (k > last) last = k;
    }
  });
  if (first > last) return null;
  const volume = new Float64Array(last - first + 1);
  let total = 0;
  pages.forEach((p, pi) => {
    for (let i = 0; i < p.n; i++) {
      if (!keep(pi, i)) continue;
      volume[rowIndex(p.price[i], rowSize) - first] += p.qty[i];
      total += p.qty[i];
    }
  });
  return fromRows(volume, first, rowSize, total, valueArea);
}

function fromRows(volume: Float64Array, first: number, rowSize: number, total: number, valueArea: number): Profile | null {
  if (total <= 0) return null;
  const { poc, lo, hi } = pocAndValueArea(volume, valueArea);
  return {
    rowSize,
    rows: Array.from(volume, (v, i) => ({ price: rowPrice(first + i, rowSize), volume: v })),
    poc: rowPrice(first + poc + 0.5, rowSize),
    val: rowPrice(first + lo, rowSize),
    vah: rowPrice(first + hi + 1, rowSize),
    total,
  };
}

const STEPS = [1, 2, 2.5, 5, 10];

/**
 * A row size for `span` of price: the smallest round multiple of the tick
 * (1, 2, 2.5 or 5 × a power of ten) that needs at most `maxRows` rows.
 * Never smaller than one tick.
 */
export function rowSizeFor(tickSize: number, span: number, maxRows: number): number {
  const need = span / maxRows / tickSize;
  if (!(need > 1)) return tickSize;
  const pow = 10 ** Math.floor(Math.log10(need));
  const m = STEPS.map((f) => f * pow).find((m) => Number.isInteger(m) && m >= need * (1 - 1e-9)) ?? 10 * pow;
  return Number((tickSize * m).toPrecision(12));
}
