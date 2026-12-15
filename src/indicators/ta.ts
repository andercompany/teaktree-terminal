// The built-in indicator maths scripts call as `ta.ema(close, 14)` and so on.
//
// Everything lives inside ONE self-contained factory, `createTa`, that uses
// nothing from outside itself (only Math and plain arrays). That is what lets
// the sandbox inject the very same code: it turns `createTa` back into source
// text with `createTa.toString()` and runs it inside QuickJS. Keep it that way:
// no imports, no module-level helpers, no TypeScript-only runtime features
// (enums, parameter properties) inside the factory.
//
// Numbers match TA-Lib 0.8.4 (the industry-standard C library) to 1e-9 on the
// golden fixture in ./fixtures, including where each series starts:
// - sma(n): first value at the n-th candle.
// - ema(n): seeded with the SMA of the first n values (TA-Lib's default), first
//   value at the n-th candle, then k = 2 / (n + 1).
// - rsi(n): Wilder's smoothing, first value at candle n + 1 (it needs n price
//   changes). If prices did not move at all, the value is 50, as in TA-Lib 0.8.4.
// - macd(fast, slow, signal): TA-Lib's way, which differs from
//   "ema(fast) - ema(slow)" during the first few hundred candles: both EMAs
//   start on the same candle (the slow one's first), the fast one seeded with
//   the SMA of the fast-length values ending there. All three lines start on
//   candle slow + signal - 1. A slow shorter than fast is swapped, as in TA-Lib.
// Where teaktree differs from TA-Lib, on purpose:
// - Missing values (null, NaN, undefined) in the input: TA-Lib spreads NaN.
//   Here, leading missing values are skipped (a series can start later, e.g.
//   an EMA of an RSI). A missing value inside a window gives null for that
//   window; for ema/rma/rsi/macd it gives null at that candle and the
//   smoothing carries on from the last good value.
// - stdev: population standard deviation computed in two passes (exact).
//   TA-Lib uses one pass (mean of squares minus square of mean), which loses
//   precision at high prices and returns 0 below a variance of 1e-8 (it would
//   say 0 for most sub-cent coins). Same result to 1e-9 on the fixture.
// - rma (Wilder's moving average) has no TA-Lib function; it is ema with
//   k = 1 / n, seeded with the SMA, like TradingView's.

/** A series as scripts see it: one value per candle, oldest first. */
export type Series = ArrayLike<number | null | undefined>;
export type Values = (number | null)[];

export function createTa() {
  const isNum = (v: unknown): v is number => typeof v === "number" && v === v && v !== Infinity && v !== -Infinity;

  function checkSeries(fn: string, src: unknown): ArrayLike<unknown> {
    if (src === null || typeof src !== "object" || typeof (src as ArrayLike<unknown>).length !== "number") {
      throw new TypeError(`ta.${fn}: the first value must be a series (a list of numbers), like close`);
    }
    return src as ArrayLike<unknown>;
  }

  function checkLength(fn: string, name: string, n: unknown, min: number): number {
    if (typeof n !== "number" || !Number.isInteger(n) || n < min) {
      throw new RangeError(`ta.${fn}: ${name} must be a whole number of ${min} or more (got ${String(n)})`);
    }
    return n;
  }

  function empty(len: number): Values {
    const out: Values = new Array(len);
    for (let i = 0; i < len; i++) out[i] = null;
    return out;
  }

  /** Simple moving average. Same running-sum order as TA-Lib. */
  function sma(src: Series, length: number): Values {
    const s = checkSeries("sma", src);
    const n = checkLength("sma", "length", length, 1);
    const len = s.length;
    const out = empty(len);
    let sum = 0;
    let missing = 0;
    for (let i = 0; i < len; i++) {
      const v = s[i];
      if (isNum(v)) sum += v;
      else missing++;
      if (i >= n - 1) {
        if (missing === 0) out[i] = sum / n;
        const t = s[i - n + 1];
        if (isNum(t)) sum -= t;
        else missing--;
      }
    }
    return out;
  }

  /** Exponential smoothing with factor k, seeded with the SMA of the first n good values. */
  function smooth(s: ArrayLike<unknown>, n: number, k: number): Values {
    const len = s.length;
    const out = empty(len);
    let seedSum = 0;
    let seedCount = 0;
    let prev = 0;
    let seeded = false;
    for (let i = 0; i < len; i++) {
      const v = s[i];
      if (!isNum(v)) {
        if (!seeded) {
          seedSum = 0;
          seedCount = 0;
        }
        continue;
      }
      if (!seeded) {
        seedSum += v;
        seedCount++;
        if (seedCount === n) {
          prev = seedSum / n;
          seeded = true;
          out[i] = prev;
        }
        continue;
      }
      prev = (v - prev) * k + prev;
      out[i] = prev;
    }
    return out;
  }

  /** Exponential moving average, k = 2 / (length + 1), seeded with the SMA (TA-Lib default). */
  function ema(src: Series, length: number): Values {
    const s = checkSeries("ema", src);
    const n = checkLength("ema", "length", length, 1);
    return smooth(s, n, 2.0 / (n + 1));
  }

  /** Wilder's moving average (RMA), k = 1 / length, seeded with the SMA. */
  function rma(src: Series, length: number): Values {
    const s = checkSeries("rma", src);
    const n = checkLength("rma", "length", length, 1);
    return smooth(s, n, 1.0 / n);
  }

  /** Relative strength index, Wilder's smoothing, same operation order as TA-Lib. */
  function rsi(src: Series, length: number): Values {
    const s = checkSeries("rsi", src);
    const n = checkLength("rsi", "length", length, 1);
    const len = s.length;
    const out = empty(len);
    let prevValue = 0;
    let started = false;
    let changes = 0;
    let gain = 0;
    let loss = 0;
    for (let i = 0; i < len; i++) {
      const v = s[i];
      if (!isNum(v)) {
        if (changes < n) {
          started = false;
          changes = 0;
          gain = 0;
          loss = 0;
        }
        continue;
      }
      if (!started) {
        prevValue = v;
        started = true;
        continue;
      }
      const diff = v - prevValue;
      prevValue = v;
      if (changes < n) {
        if (diff < 0) loss -= diff;
        else gain += diff;
        changes++;
        if (changes < n) continue;
        loss /= n;
        gain /= n;
      } else {
        loss *= n - 1;
        gain *= n - 1;
        if (diff < 0) loss -= diff;
        else gain += diff;
        loss /= n;
        gain /= n;
      }
      const total = gain + loss;
      out[i] = total !== 0 ? 100.0 * (gain / total) : 50;
    }
    return out;
  }

  /** MACD the TA-Lib way. Returns the MACD line, the signal line and the histogram. */
  function macd(src: Series, fast = 12, slow = 26, signal = 9): { macd: Values; signal: Values; hist: Values } {
    const s = checkSeries("macd", src);
    let f = checkLength("macd", "fast length", fast, 1);
    let sl = checkLength("macd", "slow length", slow, 1);
    const sg = checkLength("macd", "signal length", signal, 1);
    if (sl < f) {
      const t = sl;
      sl = f;
      f = t;
    }
    const len = s.length;
    const outMacd = empty(len);
    const outSignal = empty(len);
    const outHist = empty(len);
    const kSlow = 2.0 / (sl + 1);
    const kFast = 2.0 / (f + 1);
    const kSig = 2.0 / (sg + 1);
    // Good values seen so far, kept only as long as the seed window needs.
    const window: number[] = [];
    let seeded = false;
    let slowPrev = 0;
    let fastPrev = 0;
    let sigSum = 0;
    let sigCount = 0;
    let sigPrev = 0;
    let sigSeeded = false;
    for (let i = 0; i < len; i++) {
      const v = s[i];
      if (!isNum(v)) {
        if (!seeded) window.length = 0;
        continue;
      }
      if (!seeded) {
        window.push(v);
        if (window.length < sl) continue;
        // Both EMAs start here, each seeded with its own SMA, in TA-Lib's summing order.
        let sumSlow = 0;
        for (let j = 0; j < sl; j++) sumSlow += window[j];
        let sumFast = 0;
        for (let j = sl - f; j < sl; j++) sumFast += window[j];
        slowPrev = sumSlow / sl;
        fastPrev = sumFast / f;
        seeded = true;
        window.length = 0;
      } else {
        slowPrev = (v - slowPrev) * kSlow + slowPrev;
        fastPrev = (v - fastPrev) * kFast + fastPrev;
      }
      const m = fastPrev - slowPrev;
      if (!sigSeeded) {
        sigSum += m;
        sigCount++;
        if (sigCount < sg) continue;
        sigPrev = sigSum / sg;
        sigSeeded = true;
      } else {
        sigPrev = (m - sigPrev) * kSig + sigPrev;
      }
      outMacd[i] = m;
      outSignal[i] = sigPrev;
      outHist[i] = m - sigPrev;
    }
    return { macd: outMacd, signal: outSignal, hist: outHist };
  }

  function extreme(fn: string, src: Series, length: number, higher: boolean): Values {
    const s = checkSeries(fn, src);
    const n = checkLength(fn, "length", length, 1);
    const len = s.length;
    const out = empty(len);
    let missing = 0;
    for (let i = 0; i < len; i++) {
      if (!isNum(s[i])) missing++;
      if (i >= n) {
        if (!isNum(s[i - n])) missing--;
      }
      if (i < n - 1 || missing > 0) continue;
      let best = s[i - n + 1] as number;
      for (let j = i - n + 2; j <= i; j++) {
        const v = s[j] as number;
        if (higher ? v > best : v < best) best = v;
      }
      out[i] = best;
    }
    return out;
  }

  /** Highest value over the last `length` candles, this one included. */
  function highest(src: Series, length: number): Values {
    return extreme("highest", src, length, true);
  }

  /** Lowest value over the last `length` candles, this one included. */
  function lowest(src: Series, length: number): Values {
    return extreme("lowest", src, length, false);
  }

  /** Population standard deviation over the last `length` candles (two-pass, exact). */
  function stdev(src: Series, length: number): Values {
    const s = checkSeries("stdev", src);
    const n = checkLength("stdev", "length", length, 1);
    const mean = sma(s as Series, n);
    const len = s.length;
    const out = empty(len);
    for (let i = n - 1; i < len; i++) {
      const m = mean[i];
      if (m === null) continue;
      let sq = 0;
      for (let j = i - n + 1; j <= i; j++) {
        const d = (s[j] as number) - m;
        sq += d * d;
      }
      out[i] = Math.sqrt(sq / n);
    }
    return out;
  }

  function cross(fn: string, a: Series | number, b: Series | number, over: boolean): boolean[] {
    const aIsNum = typeof a === "number";
    const bIsNum = typeof b === "number";
    if (!aIsNum) checkSeries(fn, a);
    if (!bIsNum) checkSeries(fn, b);
    if (aIsNum && bIsNum) throw new TypeError(`ta.${fn}: at least one value must be a series`);
    const len = aIsNum ? (b as Series).length : (a as Series).length;
    const at = (x: Series | number, i: number) => (typeof x === "number" ? x : x[i]);
    const out: boolean[] = new Array(len);
    for (let i = 0; i < len; i++) {
      out[i] = false;
      if (i === 0) continue;
      const a0 = at(a, i - 1);
      const a1 = at(a, i);
      const b0 = at(b, i - 1);
      const b1 = at(b, i);
      if (!isNum(a0) || !isNum(a1) || !isNum(b0) || !isNum(b1)) continue;
      out[i] = over ? a1 > b1 && a0 <= b0 : a1 < b1 && a0 >= b0;
    }
    return out;
  }

  /** true on each candle where `a` moves from at-or-below `b` to above it. `b` may be a number. */
  function crossover(a: Series | number, b: Series | number): boolean[] {
    return cross("crossover", a, b, true);
  }

  /** true on each candle where `a` moves from at-or-above `b` to below it. `b` may be a number. */
  function crossunder(a: Series | number, b: Series | number): boolean[] {
    return cross("crossunder", a, b, false);
  }

  return { sma, ema, rma, rsi, macd, highest, lowest, stdev, crossover, crossunder };
}

export type Ta = ReturnType<typeof createTa>;

/** The helpers for use outside the sandbox (tests, the screen). */
export const ta: Ta = createTa();
