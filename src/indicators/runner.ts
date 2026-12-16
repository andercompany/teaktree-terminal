// Seam 3: the indicator runner the screen calls. Scripts run in QuickJS
// (WebAssembly) inside a dedicated Web Worker:
// - the screen never freezes, whatever the script does;
// - the worker has a watchdog: if a run isn't back by limits.ms + a margin
//   (a built-in call that ignores QuickJS's own stop, or a crash), the whole
//   worker is terminated and a fresh one started; the run reports "timeout";
// - runs go one at a time, in the order asked.
// Chosen by measurement over a plain Web Worker (2026-12-14, headless Chrome):
// EMA+RSI on 10,000 candles ~19 ms per run here vs ~3 ms in a plain worker,
// but a plain worker still reached the network through import() and had no
// memory limit (allocated 4 GB). Adds ~250 KB gzip, loaded on the first run.
//
// Where there is no Worker (Node, i.e. the tests), the same sandbox runs in
// the calling thread; there only QuickJS's own time and memory limits apply.

import type { Candle } from "../data/source";
import { DEFAULT_LIMITS, type IndicatorRunner, type InputValue, type RunLimits, type RunResult } from "./contract";
import type { Sandbox } from "./sandbox";
import type { RunRequest, WorkerMessage } from "./runner.worker";

/** Extra time the watchdog allows past limits.ms before killing the worker. */
export const WATCHDOG_MARGIN_MS = 500;
/** How long a new worker may take to load QuickJS. */
export const LOAD_TIMEOUT_MS = 10_000;

/** Candle columns, in the order packCandles lays them out. */
export const COLUMNS = ["time", "open", "high", "low", "close", "volume", "buyVolume"] as const;

/**
 * Candles as one flat Float64Array: all times, then all opens, … then all buy
 * volumes. A missing number becomes NaN, which scripts read as "no value".
 */
export function packCandles(candles: Candle[]): Float64Array {
  const n = candles.length;
  const out = new Float64Array(n * COLUMNS.length);
  for (let i = 0; i < n; i++) {
    const c = candles[i];
    out[i] = c.time;
    out[n + i] = c.open;
    out[2 * n + i] = c.high;
    out[3 * n + i] = c.low;
    out[4 * n + i] = c.close;
    out[5 * n + i] = c.volume;
    out[6 * n + i] = c.buyVolume;
  }
  return out;
}

const fail = (kind: "runtime" | "timeout", message: string): RunResult => ({ ok: false, error: { kind, message } });

export function createIndicatorRunner(): IndicatorRunner {
  return typeof Worker === "function" ? workerRunner() : inProcessRunner();
}

/** Runs tasks one after another; a failed task doesn't block the next. */
function serial() {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const p = tail.then(task);
    tail = p.catch(() => undefined);
    return p;
  };
}

function workerRunner(): IndicatorRunner {
  let worker: Worker | null = null;
  let ready: Promise<string | null> | null = null; // null = ready, string = why it failed
  let finishCurrent: ((r: RunResult) => void) | null = null;
  let disposed = false;
  let nextId = 1;
  const queue = serial();

  function kill() {
    worker?.terminate();
    worker = null;
    ready = null;
  }

  function spawn() {
    const w = new Worker(new URL("./runner.worker.ts", import.meta.url), { type: "module" });
    worker = w;
    ready = new Promise((resolve) => {
      const timer = setTimeout(() => resolve("it took too long to load"), LOAD_TIMEOUT_MS);
      w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
        if (ev.data.type === "ready" || ev.data.type === "failed") {
          clearTimeout(timer);
          resolve(ev.data.type === "ready" ? null : ev.data.message);
        }
      };
      w.onerror = (ev) => {
        ev.preventDefault();
        clearTimeout(timer);
        resolve(ev.message || "it failed to start");
      };
    });
  }

  async function runOne(source: string, candles: Candle[], inputs: Record<string, InputValue>, limits: RunLimits) {
    if (disposed) return fail("runtime", "The script runner was closed.");
    if (!worker) spawn();
    const problem = await ready;
    const w = worker;
    if (problem !== null || !w) {
      kill();
      return fail("runtime", `The script sandbox couldn't start (${problem ?? "closed"}). Try again.`);
    }
    return new Promise<RunResult>((resolve) => {
      const id = nextId++;
      const packed = packCandles(candles);
      const ms = typeof limits.ms === "number" && limits.ms > 0 ? limits.ms : DEFAULT_LIMITS.ms;
      const done = (r: RunResult) => {
        clearTimeout(timer);
        finishCurrent = null;
        resolve(r);
      };
      finishCurrent = done;
      const timer = setTimeout(() => {
        kill();
        if (!disposed) spawn(); // warm a fresh worker for the next run
        done(fail("timeout", `The script ran longer than ${ms} ms and was stopped.`));
      }, ms + WATCHDOG_MARGIN_MS);
      w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
        if (ev.data.type === "result" && ev.data.id === id) done(ev.data.result);
      };
      w.onerror = (ev) => {
        ev.preventDefault();
        kill();
        done(fail("runtime", "The script sandbox crashed. Run the script again."));
      };
      const req: RunRequest = { id, source, packed, inputs, limits: { ms, memoryMb: limits.memoryMb } };
      w.postMessage(req, [packed.buffer]);
    });
  }

  return {
    run(source, candles, inputs, limits = DEFAULT_LIMITS) {
      return queue(() => runOne(source, candles, inputs, limits));
    },
    dispose() {
      disposed = true;
      kill();
      finishCurrent?.(fail("runtime", "The script runner was closed."));
    },
  };
}

function inProcessRunner(): IndicatorRunner {
  let loading: Promise<Sandbox> | null = null;
  let disposed = false;
  const queue = serial();
  // Kept out of the browser bundle on purpose: the browser always has Worker.
  const nodeSandbox = "./sandbox.node";
  const load = () =>
    (loading ??= (import(/* @vite-ignore */ nodeSandbox) as Promise<typeof import("./sandbox.node")>).then((m) =>
      m.loadNodeSandbox(),
    ));

  return {
    run(source, candles, inputs, limits = DEFAULT_LIMITS) {
      return queue(async () => {
        if (disposed) return fail("runtime", "The script runner was closed.");
        try {
          const sandbox = await load();
          return await sandbox.run(source, packCandles(candles), inputs, limits);
        } catch (e) {
          loading = null;
          return fail("runtime", `The script sandbox couldn't start (${e instanceof Error ? e.message : String(e)}).`);
        }
      });
    },
    dispose() {
      disposed = true;
    },
  };
}
