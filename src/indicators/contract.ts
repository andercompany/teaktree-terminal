// Seam 3: the indicator runner. A user's script + candles + settings in,
// plots and markers out, or a clear error. Whatever runs the script (a Web
// Worker, QuickJS in WebAssembly, or QuickJS inside the Rust engine) sits
// behind this one function, so it can be swapped without touching the screen.
//
// Shapes from the phase 2 spec (docs/plans/teaktree-terminal-phase2.md).
// The helper names scripts use (ta.ema, plot, input.number…) are PROVISIONAL:
// naming is Ander's product choice and may change.

import type { Candle } from "../data/source";

export type InputValue = number | boolean | string;

/** A setting the script declares, shown as a form field. */
export type InputSpec =
  | { id: string; title: string; type: "number"; default: number; min?: number; max?: number; step?: number }
  | { id: string; title: string; type: "bool"; default: boolean }
  | { id: string; title: string; type: "choice"; default: string; options: string[] }
  | { id: string; title: string; type: "color"; default: string };

export interface IndicatorMeta {
  name: string;
  /** true: draws on the price chart. false: gets its own pane below. */
  overlay: boolean;
  inputs: InputSpec[];
}

export interface Plot {
  id: string;
  title: string;
  /** "price" = on the price chart; "own" = the indicator's own pane. */
  pane: "price" | "own";
  kind: "line" | "histogram";
  /** CSS colour, or a teaktree drawing-colour name (default, blue, green, red, amber, violet). */
  color: string;
  /** One value per input candle, same order; null = no value (e.g. before an EMA has enough data). */
  values: (number | null)[];
}

export interface Marker {
  /** Unix seconds; must be one of the candles' times. */
  time: number;
  position: "above" | "below";
  shape: "arrowUp" | "arrowDown" | "circle" | "square";
  color: string;
  text?: string;
}

export interface RunLimits {
  /** Wall-clock budget for one run, in milliseconds. */
  ms: number;
  /** Memory budget, in megabytes. */
  memoryMb: number;
}

export const DEFAULT_LIMITS: RunLimits = { ms: 1000, memoryMb: 64 };

export type RunErrorKind = "syntax" | "runtime" | "timeout" | "memory";

export type RunResult =
  | { ok: true; meta: IndicatorMeta; plots: Plot[]; markers: Marker[] }
  | { ok: false; error: { kind: RunErrorKind; message: string; line?: number } };

/**
 * Runs one script. Must never throw, never hang past limits.ms (plus a small
 * margin), and must leave the next run working after any failure. A script
 * must not reach the network, files, timers, or the page.
 */
export interface IndicatorRunner {
  run(
    source: string,
    candles: Candle[],
    inputs: Record<string, InputValue>,
    limits?: RunLimits,
  ): Promise<RunResult>;
  /** Frees the sandbox (worker, wasm module). */
  dispose(): void;
}

/** A saved script, as the engine stores it. */
export interface ScriptFile {
  format: "teaktree-script";
  version: 1;
  id: string;
  name: string;
  source: string;
  createdAt: number;
  updatedAt: number;
}

/** An indicator placed on a chart or trade idea. */
export interface IndicatorUse {
  scriptId: string;
  inputs: Record<string, InputValue>;
  visible: boolean;
  /**
   * Where it is drawn. Missing (every file saved before phase 5): the script
   * decides, as before: price plots on the candles, the rest in its own pane.
   * "price": everything on the candles. Any other name (letters, digits, "-",
   * "_"): a pane below, shared with every indicator that has the same name.
   */
  pane?: string;
  /**
   * The trader's own look per line, by Plot.id, set from the legend's gear.
   * A missing field (or no entry) keeps what the script asked for.
   */
  styles?: Record<string, PlotStyle>;
}

/** Colour is one of the six drawing colours, so it follows dark and light mode like drawings do. */
export interface PlotStyle {
  color?: "default" | "blue" | "green" | "red" | "amber" | "violet";
  width?: 1 | 2 | 3;
  dashed?: boolean;
}
