// Keeps the indicators on a chart in step with its candles: runs each script
// when candles load, older history arrives, or its code or settings change,
// and at most once per `tickMs` while live ticks stream in. Only the newest
// answer is drawn: a result for code that has since changed, for a removed
// indicator, or from before the pair changed is dropped. Chart.tsx calls
// this; it holds no chart objects itself, so it is tested with fakes.

import type { Candle } from "../data/source";
import type { InputValue, PlotStyle, RunResult } from "../indicators/contract";
import type { IndicatorResult } from "./IndicatorLayer";

/** An indicator on this chart, with its code (from the saved script). */
export interface ChartIndicator {
  scriptId: string;
  source: string;
  inputs: Record<string, InputValue>;
  visible: boolean;
  /** IndicatorUse.pane: where it is drawn (missing = the script decides). Only the chart's layout uses it. */
  pane?: string;
  /** IndicatorUse.styles: the trader's line looks. Only the chart uses it; a change never re-runs the script. */
  styles?: Record<string, PlotStyle>;
}

export type IndicatorError = Extract<RunResult, { ok: false }>["error"];

/** The parts of IndicatorLayer the feed uses. */
export interface FeedLayer {
  set(key: string, result: IndicatorResult, candles: readonly Candle[], visible?: boolean): void;
  setVisible(key: string, visible: boolean): void;
  remove(key: string): void;
  clear(): void;
}

/** The part of IndicatorRunner the feed uses. */
export interface FeedRunner {
  run(source: string, candles: Candle[], inputs: Record<string, InputValue>): Promise<RunResult>;
}

export interface IndicatorFeed {
  /** The indicators this chart should show, in order. */
  setIndicators(list: readonly ChartIndicator[]): void;
  /** The chart's candles changed. "full": loaded or older history; "tick": the live candle. */
  setCandles(candles: readonly Candle[], kind: "full" | "tick"): void;
  /** The pair or timeframe changed: take everything off until the new candles arrive. */
  reset(): void;
  dispose(): void;
}

/** Live ticks re-run each indicator at most this often. A guess, to tune once the runner is measured on real charts. */
export const TICK_MS = 1000;

interface Slot {
  ind: ChartIndicator;
  /** Source + inputs: when it changes, a run in flight is out of date. */
  code: string;
  running: boolean;
  /** Another run was asked for while one was in flight. */
  again: boolean;
  /** The error last reported, so a script failing on every tick is reported once. */
  error: string | null;
}

const codeOf = (i: ChartIndicator) => `${i.source}\u0000${JSON.stringify(i.inputs)}`;

export function createIndicatorFeed(opts: {
  runner: FeedRunner;
  layer: FeedLayer;
  /**
   * A script failed on this chart's candles (its last good drawing stays on
   * the chart), or null: it works again. Called only when this changes.
   */
  onError?: (scriptId: string, error: IndicatorError | null) => void;
  tickMs?: number;
  now?: () => number;
}): IndicatorFeed {
  const { runner, layer, onError, tickMs = TICK_MS, now = () => Date.now() } = opts;
  const slots = new Map<string, Slot>();
  let candles: Candle[] = [];
  let epoch = 0;
  let lastTickRun = -Infinity;
  let tickTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  const run = async (slot: Slot) => {
    if (disposed || candles.length === 0) return;
    if (slot.running) {
      slot.again = true;
      return;
    }
    slot.running = true;
    slot.again = false;
    const { ind, code } = slot;
    const snapshot = candles;
    const startEpoch = epoch;
    let result: RunResult;
    try {
      result = await runner.run(ind.source, snapshot, ind.inputs);
    } catch (e) {
      // The runner promises never to throw; treat it as a script error if it does.
      result = { ok: false, error: { kind: "runtime", message: (e as Error)?.message ?? String(e) } };
    }
    slot.running = false;
    const alive = slots.get(ind.scriptId) === slot && !disposed;
    // Drawn only if nothing made it out of date: same code, and no pair change (reset) since it started.
    if (alive && startEpoch === epoch && slot.code === code) {
      if (result.ok) layer.set(ind.scriptId, result, snapshot, slot.ind.visible);
      const error = result.ok ? null : result.error;
      const key = error && `${error.kind}|${error.line}|${error.message}`;
      if (key !== slot.error) {
        slot.error = key;
        onError?.(ind.scriptId, error);
      }
    }
    if (alive && slot.again) void run(slot);
  };

  const runAll = () => {
    for (const slot of slots.values()) void run(slot);
  };

  const cancelTick = () => {
    if (tickTimer) clearTimeout(tickTimer);
    tickTimer = null;
  };

  return {
    setIndicators(list) {
      const wanted = new Set(list.map((i) => i.scriptId));
      for (const id of [...slots.keys()]) {
        if (wanted.has(id)) continue;
        slots.delete(id);
        layer.remove(id);
      }
      for (const ind of list) {
        const slot = slots.get(ind.scriptId);
        const code = codeOf(ind);
        if (!slot) {
          const s: Slot = { ind, code, running: false, again: false, error: null };
          slots.set(ind.scriptId, s);
          void run(s);
        } else if (slot.code !== code) {
          slot.ind = ind;
          slot.code = code;
          void run(slot);
        } else {
          if (slot.ind.visible !== ind.visible) layer.setVisible(ind.scriptId, ind.visible);
          slot.ind = ind;
        }
      }
    },

    setCandles(next, kind) {
      // A copy: the chart changes its candle list in place on every tick.
      candles = next.slice();
      if (kind === "full") {
        cancelTick();
        runAll();
        return;
      }
      if (tickTimer) return; // a run is already planned; it will use these candles
      const wait = lastTickRun + tickMs - now();
      const fire = () => {
        tickTimer = null;
        lastTickRun = now();
        runAll();
      };
      if (wait <= 0) fire();
      else tickTimer = setTimeout(fire, wait);
    },

    reset() {
      epoch += 1;
      cancelTick();
      candles = [];
      for (const slot of slots.values()) slot.again = false;
      layer.clear();
    },

    dispose() {
      disposed = true;
      cancelTick();
      slots.clear();
    },
  };
}
