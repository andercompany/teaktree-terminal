// The indicator feed: when scripts run, and which answers reach the chart.
// A fake runner answers when the test says so; a fake layer records what
// the trader would see drawn.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Candle } from "../data/source";
import type { RunResult } from "../indicators/contract";
import { createIndicatorFeed, type ChartIndicator, type FeedLayer, type IndicatorError } from "./indicatorFeed";

const candle = (time: number, close = 100): Candle => ({ time, open: close, high: close, low: close, close, volume: 1, buyVolume: 0.5 });
const bars = (n: number, close = 100) => Array.from({ length: n }, (_, i) => candle(1000 + i * 60, close));

const okResult = (tag: string): RunResult => ({
  ok: true,
  meta: { name: tag, overlay: true, inputs: [] },
  plots: [{ id: "p", title: tag, pane: "price", kind: "line", color: "blue", values: [] }],
  markers: [],
});

/** A runner whose runs finish only when the test calls finish(). */
function fakeRunner() {
  const calls: { source: string; closes: number[]; inputs: Record<string, unknown>; resolve: (r: RunResult) => void }[] = [];
  return {
    calls,
    run: (source: string, candles: Candle[], inputs: Record<string, unknown>) =>
      new Promise<RunResult>((resolve) => calls.push({ source, closes: candles.map((c) => c.close), inputs, resolve })),
    /** Finishes call i with a result made from its own source (or the given one). */
    finish: async (i: number, r?: RunResult) => {
      calls[i].resolve(r ?? okResult(calls[i].source));
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}

function fakeLayer() {
  const drawn = new Map<string, { tag: string; n: number; visible?: boolean }>();
  const log: string[] = [];
  const layer: FeedLayer = {
    set: (key, result, candles, visible) => {
      drawn.set(key, { tag: result.meta.name, n: candles.length, visible });
      log.push(`set ${key}`);
    },
    setVisible: (key, visible) => {
      const d = drawn.get(key);
      if (d) d.visible = visible;
      log.push(`visible ${key} ${visible}`);
    },
    remove: (key) => {
      drawn.delete(key);
      log.push(`remove ${key}`);
    },
    clear: () => {
      drawn.clear();
      log.push("clear");
    },
  };
  return { layer, drawn, log };
}

const ind = (scriptId: string, source = scriptId, inputs = {}, visible = true): ChartIndicator => ({ scriptId, source, inputs, visible });

let clock = 0;
beforeEach(() => {
  vi.useFakeTimers();
  clock = 0;
});
afterEach(() => vi.useRealTimers());

function setup(onError?: (id: string, e: IndicatorError | null) => void) {
  const runner = fakeRunner();
  const { layer, drawn, log } = fakeLayer();
  const feed = createIndicatorFeed({ runner, layer, onError, tickMs: 1000, now: () => clock });
  return { runner, drawn, log, feed };
}

describe("indicator feed", () => {
  it("waits for candles, then runs every indicator once and draws it", async () => {
    const { runner, drawn, feed } = setup();
    feed.setIndicators([ind("ema"), ind("rsi")]);
    expect(runner.calls).toHaveLength(0);
    feed.setCandles(bars(50), "full");
    expect(runner.calls.map((c) => c.source)).toEqual(["ema", "rsi"]);
    await runner.finish(0);
    await runner.finish(1);
    expect([...drawn.keys()]).toEqual(["ema", "rsi"]);
    expect(drawn.get("ema")).toMatchObject({ tag: "ema", n: 50, visible: true });
  });

  it("older history re-runs with every candle", async () => {
    const { runner, drawn, feed } = setup();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(50), "full");
    await runner.finish(0);
    feed.setCandles(bars(150), "full");
    await runner.finish(1);
    expect(drawn.get("ema")?.n).toBe(150);
  });

  it("live ticks run at most once a second, always on the newest candles", async () => {
    const { runner, feed } = setup();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    await runner.finish(0);
    clock = 5000;
    feed.setCandles(bars(10, 101), "tick"); // first tick runs at once
    expect(runner.calls).toHaveLength(2);
    await runner.finish(1);
    for (const close of [102, 103, 104]) {
      clock += 100;
      feed.setCandles(bars(10, close), "tick");
    }
    expect(runner.calls).toHaveLength(2); // throttled
    clock = 6000;
    await vi.advanceTimersByTimeAsync(1000);
    expect(runner.calls).toHaveLength(3);
    expect(runner.calls[2].closes.at(-1)).toBe(104);
  });

  it("the candle list is copied, so a tick changing it in place can't change a run in flight", () => {
    const { runner, feed } = setup();
    feed.setIndicators([ind("ema")]);
    const live = bars(3);
    feed.setCandles(live, "full");
    live[2] = candle(live[2].time, 999);
    expect(runner.calls[0].closes).toEqual([100, 100, 100]);
  });

  it("asks while a run is in flight are merged into one more run", async () => {
    const { runner, feed } = setup();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    feed.setCandles(bars(11), "full");
    feed.setCandles(bars(12), "full");
    expect(runner.calls).toHaveLength(1);
    await runner.finish(0);
    expect(runner.calls).toHaveLength(2);
    expect(runner.calls[1].closes).toHaveLength(12);
  });

  it("a settings change re-runs; an answer for the old settings is not drawn", async () => {
    const { runner, drawn, feed } = setup();
    feed.setIndicators([ind("ema", "v1", { length: 14 })]);
    feed.setCandles(bars(10), "full");
    feed.setIndicators([ind("ema", "v1", { length: 20 })]);
    await runner.finish(0); // the length-14 answer
    expect(drawn.has("ema")).toBe(false);
    expect(runner.calls[1].inputs).toEqual({ length: 20 });
    await runner.finish(1);
    expect(drawn.get("ema")?.tag).toBe("v1");
  });

  it("hide and show do not re-run the script", async () => {
    const { runner, drawn, feed } = setup();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    await runner.finish(0);
    feed.setIndicators([ind("ema", "ema", {}, false)]);
    expect(runner.calls).toHaveLength(1);
    expect(drawn.get("ema")?.visible).toBe(false);
  });

  it("removing an indicator takes it off, and its late answer is dropped", async () => {
    const { runner, drawn, log, feed } = setup();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    feed.setIndicators([]);
    await runner.finish(0);
    expect(drawn.size).toBe(0);
    expect(log).toEqual(["remove ema"]);
  });

  it("a pair change clears the chart and drops answers for the old pair", async () => {
    const { runner, drawn, feed } = setup();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    feed.reset();
    feed.setCandles(bars(20), "full"); // new pair loaded while the old run is in flight
    await runner.finish(0); // old pair's answer
    expect(drawn.size).toBe(0);
    expect(runner.calls).toHaveLength(2);
    expect(runner.calls[1].closes).toHaveLength(20);
    await runner.finish(1);
    expect(drawn.get("ema")?.n).toBe(20);
  });

  it("an error is reported once and keeps the last good drawing; recovery is reported too", async () => {
    const errors: (string | null)[] = [];
    const { runner, drawn, feed } = setup((id, e) => errors.push(e ? `${id}: line ${e.line}: ${e.message}` : `${id}: ok`));
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    await runner.finish(0);
    const boom: RunResult = { ok: false, error: { kind: "runtime", message: "boom", line: 3 } };
    feed.setCandles(bars(11), "full");
    await runner.finish(1, boom);
    feed.setCandles(bars(12), "full");
    await runner.finish(2, boom);
    expect(errors).toEqual(["ema: line 3: boom"]);
    expect(drawn.get("ema")?.n).toBe(10);
    feed.setCandles(bars(13), "full");
    await runner.finish(3);
    expect(errors).toEqual(["ema: line 3: boom", "ema: ok"]);
  });

  it("a runner that throws counts as a script error, and the next run still works", async () => {
    const errors: string[] = [];
    const { drawn, feed } = (() => {
      let n = 0;
      const { layer, drawn } = fakeLayer();
      const runner = { run: async () => (n++ === 0 ? Promise.reject(new Error("worker died")) : okResult("ema")) };
      const feed = createIndicatorFeed({ runner, layer, onError: (_, e) => e && errors.push(e.message), now: () => clock });
      return { drawn, feed };
    })();
    feed.setIndicators([ind("ema")]);
    feed.setCandles(bars(10), "full");
    await vi.advanceTimersByTimeAsync(0);
    expect(errors).toEqual(["worker died"]);
    feed.setCandles(bars(11), "full");
    await vi.advanceTimersByTimeAsync(0);
    expect(drawn.get("ema")?.n).toBe(11);
  });
});
