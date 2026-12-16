import { describe, expect, it } from "vitest";
import type { Candle } from "../data/source";
import { rowSizeFor, volumeProfile } from "./profile";

const bar = (low: number, high: number, volume: number, time = 0): Candle => ({ time, open: low, high, low, close: high, volume, buyVolume: volume / 2 });
/** A candle that stays inside row k (row size rs), so all its volume lands there. */
const inRow = (k: number, rs: number, volume: number) => bar(k * rs + rs * 0.2, k * rs + rs * 0.6, volume);

describe("volumeProfile", () => {
  it("is null for no candles or no volume", () => {
    expect(volumeProfile([], 1)).toBeNull();
    expect(volumeProfile([bar(100, 101, 0)], 1)).toBeNull();
  });

  it("a single candle with high == low fills one row; POC is that row's middle", () => {
    expect(volumeProfile([bar(100.5, 100.5, 10)], 1)).toEqual({
      rowSize: 1,
      rows: [{ price: 100, volume: 10 }],
      poc: 100.5,
      val: 100,
      vah: 101,
      total: 10,
    });
  });

  it("spreads each candle's volume evenly over the rows its range touches", () => {
    // 30 over rows 100, 101, 102 (10 each) and 20 in row 101.
    const p = volumeProfile([bar(100, 102.5, 30), bar(101.2, 101.8, 20)], 1)!;
    expect(p.rows).toEqual([
      { price: 100, volume: 10 },
      { price: 101, volume: 30 },
      { price: 102, volume: 10 },
    ]);
    expect(p.total).toBe(50);
    expect(p.poc).toBe(101.5);
    // 70% of 50 = 35: POC 30, then the neighbours tie at 10 each and the row above wins.
    expect([p.val, p.vah]).toEqual([101, 103]);
  });

  it("a high exactly on a row edge touches the row that starts there", () => {
    const p = volumeProfile([bar(100, 102, 30)], 1)!;
    expect(p.rows.map((r) => r.price)).toEqual([100, 101, 102]);
    expect(p.rows.map((r) => r.volume)).toEqual([10, 10, 10]);
  });

  it("the value area grows towards the larger neighbour until it holds 70% of the volume", () => {
    // Rows 0..40 by 10: volumes 5, 1, 10, 3, 2 (total 21, 70% = 14.7).
    // POC 10 → above 3 beats below 1 (13) → above 2 beats below 1 (15).
    const p = volumeProfile([5, 1, 10, 3, 2].map((v, k) => inRow(k, 10, v)), 10)!;
    expect(p.poc).toBe(25);
    expect([p.val, p.vah]).toEqual([20, 50]);
  });

  it("when one side runs out the value area keeps growing on the other", () => {
    // Volumes 8, 1, 10, 3 (total 22, 70% = 15.4): 10 → +3 (above, then nothing left above) → +1 → +8.
    const p = volumeProfile([8, 1, 10, 3].map((v, k) => inRow(k, 10, v)), 10)!;
    expect([p.val, p.vah]).toEqual([0, 40]);
  });

  it("a tie for the POC goes to the row nearest the middle of the profile, then the lower one", () => {
    const nearMiddle = volumeProfile([4, 1, 1, 4, 1].map((v, k) => inRow(k, 10, v)), 10)!;
    expect(nearMiddle.poc).toBe(35);
    const equallyFar = volumeProfile([4, 1, 4].map((v, k) => inRow(k, 10, v)), 10)!;
    expect(equallyFar.poc).toBe(5);
  });

  it("keeps empty rows between candles that do not overlap", () => {
    const p = volumeProfile([inRow(0, 10, 2), inRow(3, 10, 1)], 10)!;
    expect(p.rows).toEqual([
      { price: 0, volume: 2 },
      { price: 10, volume: 0 },
      { price: 20, volume: 0 },
      { price: 30, volume: 1 },
    ]);
  });

  it("a value area of 100% covers every row", () => {
    const p = volumeProfile([8, 1, 10, 3].map((v, k) => inRow(k, 10, v)), 10, 1)!;
    expect([p.val, p.vah]).toEqual([0, 40]);
  });

  it("row prices are clean multiples of the row size (no 0.30000000000000004)", () => {
    const p = volumeProfile([bar(0.1, 0.35, 3)], 0.05)!;
    expect(p.rows.map((r) => r.price)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3, 0.35]);
  });
});

describe("rowSizeFor", () => {
  it("picks a round multiple of the tick that gives 60 to 120 rows", () => {
    expect(rowSizeFor(0.01, 100, 120)).toBe(1);
    expect(rowSizeFor(0.01, 1000, 120)).toBe(10);
    expect(rowSizeFor(0.01, 30, 120)).toBe(0.25);
    expect(rowSizeFor(1e-8, 2e-6, 120)).toBe(2e-8);
    for (let span = 10; span < 100_000; span *= 1.37) {
      const size = rowSizeFor(0.01, span, 120);
      const rows = span / size;
      expect(rows).toBeGreaterThanOrEqual(60);
      expect(rows).toBeLessThanOrEqual(120);
      expect(Math.abs(size / 0.01 - Math.round(size / 0.01))).toBeLessThan(1e-9);
    }
  });

  it("is never smaller than one tick", () => {
    expect(rowSizeFor(0.01, 0.5, 120)).toBe(0.01);
    expect(rowSizeFor(0.01, 0, 120)).toBe(0.01);
  });
});

describe("speed", () => {
  /** 1m candles of a BTC-like random walk (seeded, so every run gets the same candles). */
  function walk(n: number): Candle[] {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let price = 87_000;
    const start = Date.UTC(2026, 11, 1) / 1000;
    return Array.from({ length: n }, (_, i) => {
      const open = price;
      price = Math.round((price + (rand() - 0.5) * 60) * 100) / 100;
      const high = Math.max(open, price) + Math.round(rand() * 2000) / 100;
      const low = Math.min(open, price) - Math.round(rand() * 2000) / 100;
      return { time: start + i * 60, open, high, low, close: price, volume: rand() * 20, buyVolume: 0 };
    });
  }
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[2];

  it.each([1_000, 10_000])("volume profile and market profile over %i candles: median of 5 runs after 1 warm-up", async (n) => {
    const { tpoSessions } = await import("./tpo");
    const candles = walk(n);
    const span = Math.max(...candles.map((c) => c.high)) - Math.min(...candles.map((c) => c.low));
    const volumeRows = rowSizeFor(0.01, span, 120);
    const letterRows = rowSizeFor(0.01, span, 60);
    const timed = <T>(f: () => T): [number[], T] => {
      let out = f();
      const runs: number[] = [];
      for (let i = 0; i < 5; i++) {
        const t0 = performance.now();
        out = f();
        runs.push(performance.now() - t0);
      }
      return [runs, out];
    };
    const [vp, profile] = timed(() => volumeProfile(candles, volumeRows));
    const [tpo, sessions] = timed(() => tpoSessions(candles, letterRows));
    // The work happened: every candle's volume is in the profile, every day has its letters.
    const sum = candles.reduce((s, c) => s + c.volume, 0);
    expect(profile!.rows.reduce((s, r) => s + r.volume, 0)).toBeCloseTo(sum, 6);
    expect(sessions.length).toBeGreaterThan(0);
    const ms = (xs: number[]) => xs.map((t) => t.toFixed(2)).join(", ");
    console.log(
      `[speed] ${n} candles: volume profile median ${median(vp).toFixed(2)} ms (${profile!.rows.length} rows; runs ${ms(vp)}); ` +
        `market profile median ${median(tpo).toFixed(2)} ms (${sessions.length} days; runs ${ms(tpo)})`,
    );
    // Budget: the layer recomputes at most every 100 ms; one recompute must fit well inside a frame.
    expect(median(vp)).toBeLessThan(16);
    expect(median(tpo)).toBeLessThan(16);
  });
});
