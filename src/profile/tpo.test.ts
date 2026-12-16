import { describe, expect, it } from "vitest";
import type { Candle } from "../data/source";
import { tpoSessions } from "./tpo";

const D = Date.UTC(2026, 11, 16) / 1000;
const DAY = 86_400;
const MIN = 60;
const bar = (time: number, low: number, high: number): Candle => ({ time, open: low, high, low, close: high, volume: 1, buyVolume: 0.5 });

describe("tpoSessions", () => {
  it("gives no sessions for no candles", () => {
    expect(tpoSessions([], 1)).toEqual([]);
  });

  it("a single candle with high == low is one row with A", () => {
    expect(tpoSessions([bar(D, 100.5, 100.5)], 1)).toEqual([
      { start: D, rows: [{ price: 100, letters: "A" }], poc: 100.5, val: 100, vah: 101, ibHigh: 100.5, ibLow: 100.5 },
    ]);
  });

  it("one letter per 30 minutes, merged from 15m candles, marking every row the period touches", () => {
    const candles = [
      bar(D, 100, 101.5), // A, first half
      bar(D + 15 * MIN, 101, 102.4), // A, second half: A spans 100–102.4
      bar(D + 30 * MIN, 102, 103.2), // B
      bar(D + 60 * MIN, 101.5, 101.9), // C
      bar(D + 90 * MIN, 100.2, 100.8), // D
    ];
    const [s] = tpoSessions(candles, 1);
    expect(s.rows).toEqual([
      { price: 100, letters: "AD" },
      { price: 101, letters: "AC" },
      { price: 102, letters: "AB" },
      { price: 103, letters: "B" },
    ]);
    // Rows 100–102 tie at 2 letters; 101 and 102 are equally near the middle, so the lower one.
    expect(s.poc).toBe(101.5);
    // 70% of 7 letters = 4.9: 2 → +2 (above wins the tie) → +2 (below beats B's 1).
    expect([s.val, s.vah]).toEqual([100, 103]);
    // Initial balance: periods A and B.
    expect([s.ibLow, s.ibHigh]).toEqual([100, 103.2]);
  });

  it("letters run A–Z, then a–v for the 48 half hours of a day", () => {
    const [s] = tpoSessions([bar(D, 100, 100), bar(D + 26 * 30 * MIN, 100, 100), bar(D + 47 * 30 * MIN, 100, 100)], 1);
    expect(s.rows).toEqual([{ price: 100, letters: "Aav" }]);
  });

  it("each UTC day is its own session with its own letters, oldest first, whatever the input order", () => {
    const sessions = tpoSessions([bar(D + DAY, 50, 50), bar(D + DAY + 30 * MIN, 51, 51), bar(D, 100, 100)], 1);
    expect(sessions.map((s) => s.start)).toEqual([D, D + DAY]);
    expect(sessions[1].rows).toEqual([
      { price: 50, letters: "A" },
      { price: 51, letters: "B" },
    ]);
  });

  it("leaves out a day whose first half hour is missing (a partial day would show a wrong profile)", () => {
    expect(tpoSessions([bar(D + 10 * 30 * MIN, 100, 101)], 1)).toEqual([]);
    const sessions = tpoSessions([bar(D + 10 * 30 * MIN, 100, 101), bar(D + DAY, 100, 101)], 1);
    expect(sessions.map((s) => s.start)).toEqual([D + DAY]);
  });

  it("the same half hour given twice (15m and 1m candles) marks each row once", () => {
    const once = tpoSessions([bar(D, 100, 101.5)], 1);
    const twice = tpoSessions([bar(D, 100, 101.5), bar(D + MIN, 100.2, 100.6), bar(D + 2 * MIN, 101, 101.4)], 1);
    expect(twice).toEqual(once);
  });

  it("keeps empty rows where price gapped between periods", () => {
    const [s] = tpoSessions([bar(D, 100, 100), bar(D + 30 * MIN, 103, 103)], 1);
    expect(s.rows.map((r) => r.letters)).toEqual(["A", "", "", "B"]);
  });
});
