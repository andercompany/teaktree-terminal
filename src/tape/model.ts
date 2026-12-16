// The trade tape's data, kept apart from the screen so it is tested alone.
// Two lists: the newest trades, and the newest big ones. "Big only" shows the
// second, so it reaches back much further on a busy pair: on BTCUSDT the last
// 500 trades span about 20 seconds, the last 500 big ones about half an hour.

import type { Trade } from "../data/source";
import { mergeTrades } from "../data/trades";

/** Rows each list keeps. */
export const TAPE_ROWS = 500;

export interface Tape {
  /** The newest trades, oldest first. */
  all: Trade[];
  /** The newest trades worth at least the big-trade value, oldest first. */
  big: Trade[];
}

export const EMPTY_TAPE: Tape = { all: [], big: [] };

/** What a trade was worth, in the pair's quote currency. */
export const tradeValue = (t: Trade) => t.price * t.qty;

/** Both tapes as one, each trade once. */
export function joinTapes(a: Tape, b: Tape): Tape {
  return { all: mergeTrades(a.all, b.all, TAPE_ROWS), big: mergeTrades(a.big, b.big, TAPE_ROWS) };
}

/** New trades (oldest first), from the stream or the recent list; repeats are dropped. */
export function addTrades(tape: Tape, trades: readonly Trade[], big: number): Tape {
  return joinTapes(tape, { all: trades as Trade[], big: trades.filter((t) => tradeValue(t) >= big) });
}

/**
 * A new big-trade value. Raising it drops the big list's smaller trades;
 * lowering it adds the newly big ones still in the full list (older ones are gone).
 */
export function withBig(tape: Tape, big: number): Tape {
  const isBig = (t: Trade) => tradeValue(t) >= big;
  return { all: tape.all, big: mergeTrades(tape.big.filter(isBig), tape.all.filter(isBig), TAPE_ROWS) };
}

/** Decimals that show a step such as 0.01 or 0.00001. */
export const stepDecimals = (step: number) => (step > 0 ? Math.max(0, Math.min(10, Math.round(-Math.log10(step)))) : 8);

/** "14:03:27": UTC, like the chart's time axis. */
export const tapeTime = (ms: number) => new Date(ms).toISOString().slice(11, 19);

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });
/** "13.2", "533", "12.8K", "1.49M": three significant digits. */
export const tapeValue = (v: number) => compact.format(v);
