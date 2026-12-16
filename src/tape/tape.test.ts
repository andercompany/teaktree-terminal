// The trade tape's data: what the trader would see in the panel's rows.

import { describe, expect, it } from "vitest";
import type { Trade } from "../data/source";
import { addTrades, EMPTY_TAPE, stepDecimals, TAPE_ROWS, tapeTime, tapeValue, withBig } from "./model";

/** Trade `id` at price 100: worth 100 × qty. */
const trade = (id: number, qty = 1): Trade => ({ id, time: 1_765_000_000_000 + id, price: 100, qty, side: id % 2 ? "buy" : "sell" });
const range = (from: number, to: number, qty?: (id: number) => number) =>
  Array.from({ length: to - from + 1 }, (_, i) => trade(from + i, qty?.(from + i)));
const ids = (list: Trade[]) => list.map((t) => t.id);

describe("tape", () => {
  it("keeps the newest 500 trades, oldest first, and the big ones apart", () => {
    // Every 10th trade is worth 10,000; the rest 100.
    const tape = addTrades(EMPTY_TAPE, range(1, 1000, (id) => (id % 10 ? 1 : 100)), 10_000);
    expect(tape.all).toHaveLength(TAPE_ROWS);
    expect(ids(tape.all).slice(0, 2)).toEqual([501, 502]);
    expect(ids(tape.all).at(-1)).toBe(1000);
    // Big only reaches back past the 500 newest trades.
    expect(tape.big).toHaveLength(100);
    expect(ids(tape.big).slice(0, 2)).toEqual([10, 20]);
  });

  it("a trade at exactly the big value is big", () => {
    expect(ids(addTrades(EMPTY_TAPE, [trade(1, 100), trade(2, 99.99)], 10_000).big)).toEqual([1]);
  });

  it("after a reconnect, the recent list fills the gap with no trade twice", () => {
    let tape = addTrades(EMPTY_TAPE, range(1, 10), 0);
    tape = addTrades(tape, range(15, 16), 0); // live again; 11-14 were missed
    tape = addTrades(tape, range(7, 16), 0); // the recent list
    expect(ids(tape.all)).toEqual(ids(range(1, 16)));
    expect(ids(tape.big)).toEqual(ids(range(1, 16)));
  });

  it("raising the big value drops smaller trades from the big list; lowering it finds more among the newest", () => {
    const tape = addTrades(EMPTY_TAPE, [trade(1, 50), trade(2, 200), trade(3, 120), trade(4, 80)], 10_000);
    expect(ids(tape.big)).toEqual([2, 3]);
    expect(ids(withBig(tape, 15_000).big)).toEqual([2]);
    expect(ids(withBig(tape, 5_000).big)).toEqual([1, 2, 3, 4]);
    expect(withBig(tape, 5_000).all).toBe(tape.all);
  });
});

describe("tape rows", () => {
  it("time in UTC like the chart, value with three significant digits", () => {
    expect(tapeTime(Date.UTC(2026, 11, 16, 14, 3, 27, 912))).toBe("14:03:27");
    expect([0.09123, 13.18, 532.61, 12_761.47, 149_124.78, 1_490_000].map(tapeValue)).toEqual(["0.0912", "13.2", "533", "12.8K", "149K", "1.49M"]);
  });

  it("price and size decimals follow the pair's steps", () => {
    expect([0.01, 0.00001, 1, 0.1].map(stepDecimals)).toEqual([2, 5, 0, 1]);
    expect(stepDecimals(0)).toBe(8); // step unknown
  });
});
