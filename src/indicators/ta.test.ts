import { describe, expect, it } from "vitest";
import fixture from "./fixtures/talib-golden.json";
import { createTa, ta } from "./ta";

// Golden values: produced once, offline, by TA-Lib 0.8.4 (see fixture.provenance).
const close = fixture.candles.map((c) => c.close);
const exp = fixture.expected;
const TOL = 1e-9;

function expectClose(got: (number | null)[], want: (number | null)[], tol = TOL, relative = false) {
  expect(got.length).toBe(want.length);
  for (let i = 0; i < want.length; i++) {
    const w = want[i];
    if (w === null) {
      expect(got[i], `index ${i} should be null`).toBeNull();
      continue;
    }
    const g = got[i];
    expect(g, `index ${i} should have a value`).not.toBeNull();
    const err = Math.abs((g as number) - w);
    const bound = relative ? tol * Math.abs(w) : tol;
    expect(err, `index ${i}: got ${g}, TA-Lib ${w}`).toBeLessThanOrEqual(bound);
  }
}

describe("ta matches TA-Lib (golden fixture)", () => {
  it("fixture is what we think it is", () => {
    expect(fixture.provenance.talib_python_version).toBe("0.8.4");
    expect(fixture.candles).toHaveLength(300);
  });
  it("SMA 14 and 50", () => {
    expectClose(ta.sma(close, 14), exp.sma_14);
    expectClose(ta.sma(close, 50), exp.sma_50);
  });
  it("EMA 14 and 2 (seeded with the SMA)", () => {
    expectClose(ta.ema(close, 14), exp.ema_14);
    expectClose(ta.ema(close, 2), exp.ema_2);
  });
  it("RSI 14 and 2 (Wilder), including a flat stretch", () => {
    expectClose(ta.rsi(close, 14), exp.rsi_14);
    expectClose(ta.rsi(close, 2), exp.rsi_2);
    expectClose(ta.rsi(fixture.edge.flat.input, 14), fixture.edge.flat.rsi_14);
  });
  it("MACD 12/26/9 and 5/13/4, all three lines", () => {
    for (const [key, args] of [
      ["macd_12_26_9", [12, 26, 9]],
      ["macd_5_13_4", [5, 13, 4]],
    ] as const) {
      const m = ta.macd(close, ...args);
      expectClose(m.macd, exp[key].macd);
      expectClose(m.signal, exp[key].signal);
      expectClose(m.hist, exp[key].hist);
    }
    // Defaults are 12/26/9.
    expectClose(ta.macd(close).macd, exp.macd_12_26_9.macd);
  });
  it("highest, lowest and stdev 20", () => {
    expectClose(ta.highest(close, 20), exp.max_20);
    expectClose(ta.lowest(close, 20), exp.min_20);
    expectClose(ta.stdev(close, 20), exp.stddev_20);
  });
  it("sub-cent prices (1e-8) keep full precision", () => {
    const t = fixture.edge.tiny;
    expectClose(ta.rsi(t.input, 14), t.rsi_14);
    expectClose(ta.ema(t.input, 14), t.ema_14, 1e-9, true);
    expectClose(ta.sma(t.input, 14), t.sma_14, 1e-9, true);
  });
});

describe("ta behaviour beyond TA-Lib", () => {
  it("skips leading missing values, so helpers chain (EMA of RSI)", () => {
    const r = ta.rsi(close, 14);
    const e = ta.ema(r, 9);
    expect(e.slice(0, 22).every((v) => v === null)).toBe(true);
    // first value = the SMA of the first 9 RSI values
    const first9 = r.slice(14, 23) as number[];
    expect(e[22]).toBeCloseTo(first9.reduce((a, b) => a + b, 0) / 9, 12);
  });
  it("a missing value inside a window gives null for that window", () => {
    const s = [1, 2, null, 4, 5, 6];
    expect(ta.sma(s, 2)).toEqual([null, 1.5, null, null, 4.5, 5.5]);
    expect(ta.highest(s, 2)).toEqual([null, 2, null, null, 5, 6]);
  });
  it("rma is Wilder's smoothing seeded with the SMA", () => {
    expect(ta.rma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.25, 3.125]);
  });
  it("crossover / crossunder, against a series or a number", () => {
    const a = [1, 3, 2, 5, 5, 1];
    const b = [2, 2, 2, 2, 6, 0];
    expect(ta.crossover(a, b)).toEqual([false, true, false, true, false, true]);
    expect(ta.crossunder(a, b)).toEqual([false, false, false, false, true, false]);
    expect(ta.crossover([10, 30, 80, 60], 70)).toEqual([false, false, true, false]);
    expect(ta.crossover([null, 1, 3], 2)).toEqual([false, false, true]);
  });
  it("bad arguments give plain messages", () => {
    expect(() => ta.sma(close, 0)).toThrow("ta.sma: length must be a whole number of 1 or more (got 0)");
    expect(() => ta.ema(close, 2.5)).toThrow(/whole number/);
    expect(() => ta.rsi(14 as never, 14)).toThrow("ta.rsi: the first value must be a series");
  });
  it("macd swaps slow and fast like TA-Lib", () => {
    expect(ta.macd(close, 26, 12, 9)).toEqual(ta.macd(close, 12, 26, 9));
  });
});

describe("ta can be injected as source text", () => {
  it("createTa.toString() rebuilds the same helpers with nothing from outside", () => {
    const rebuilt = new Function(`return (${createTa.toString()})();`)() as typeof ta;
    expect(rebuilt.macd(close, 12, 26, 9)).toEqual(ta.macd(close, 12, 26, 9));
    expect(rebuilt.rsi(close, 14)).toEqual(ta.rsi(close, 14));
  });
});
