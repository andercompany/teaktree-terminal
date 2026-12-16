// Starting points for a new script, so the trader never faces a blank page.
// Written against the script API in src/indicators/prelude.ts. Those helper
// names are PROVISIONAL (Ander's product choice): a rename there means a
// rename here too. The tests run each template through the parser and, when
// the runner exists, through the runner.

import type { ScriptFile } from "../indicators/contract";
import { newScriptId, toScriptFile } from "./model";
import type { ScriptStorage } from "./store";

export interface ScriptTemplate {
  id: string;
  name: string;
  source: string;
}

export const CVD_TEMPLATE: ScriptTemplate = {
  id: "cvd",
  name: "CVD",
  source: `// Cumulative volume delta: what takers bought minus what they sold, added up.
// One candle's delta is buyVolume - (volume - buyVolume).
indicator({ name: "CVD", overlay: false });

// "auto" starts again each UTC day on 1h candles and shorter, never on 4h and longer.
const reset = input.choice("reset", "auto", ["auto", "day", "week", "none"], { title: "Reset each" });
const showDelta = input.bool("delta", false, { title: "Delta columns" });

const DAY = 86400;
let step = Infinity; // candle length in seconds
for (let i = 1; i < time.length; i++) step = Math.min(step, time[i] - time[i - 1]);
const period = reset === "day" || (reset === "auto" && step <= 3600) ? DAY : reset === "week" ? 7 * DAY : 0;
// Weeks start on Monday 00:00 UTC, like Binance's weekly candles (1 Jan 1970 was a Thursday).
const shift = period === 7 * DAY ? 3 * DAY : 0;
const periodOf = (t) => (period ? Math.floor((t + shift) / period) : 0);

// A day or week whose start hasn't loaded yet stays blank (NaN), so no value
// changes when older candles load as you scroll back.
const delta = [];
const cvd = [];
let sum = period && (time[0] + shift) % period !== 0 ? NaN : 0;
for (let i = 0; i < time.length; i++) {
  delta[i] = 2 * buyVolume[i] - volume[i];
  if (i > 0 && periodOf(time[i]) !== periodOf(time[i - 1])) sum = 0;
  sum += delta[i];
  cvd[i] = sum;
}
// No start loaded at all (1m late in the day): add up from the first candle instead of showing nothing.
if (cvd.length > 0 && cvd.every((v) => v !== v)) {
  sum = 0;
  for (let i = 0; i < cvd.length; i++) cvd[i] = sum += delta[i];
}

if (showDelta) {
  plot(delta.map((d) => (d >= 0 ? d : NaN)), { id: "buying", title: "Buying", kind: "histogram", color: "green" });
  plot(delta.map((d) => (d < 0 ? d : NaN)), { id: "selling", title: "Selling", kind: "histogram", color: "red" });
}
plot(cvd, { id: "cvd", title: "CVD", color: "blue" });
`,
};

/** The one CVD script the menu's "Add CVD" puts on a chart. */
export const CVD_SCRIPT_ID = "cvd";

export const TEMPLATES: ScriptTemplate[] = [
  {
    id: "ema",
    name: "Moving average (EMA)",
    source: `// Exponential moving average on the price chart.
indicator({ name: "EMA", overlay: true });

const length = input.number("length", 20, { title: "Length", min: 1 });
const colour = input.color("color", "blue", { title: "Colour" });

plot(ta.ema(close, length), { title: "EMA " + length, color: colour });
`,
  },
  {
    id: "rsi",
    name: "RSI",
    source: `// Relative strength index in its own pane, with 70 / 30 guide lines.
indicator({ name: "RSI", overlay: false });

const length = input.number("length", 14, { title: "Length", min: 1 });
const upper = input.number("upper", 70, { title: "Overbought", min: 50, max: 100 });
const lower = input.number("lower", 30, { title: "Oversold", min: 0, max: 50 });

plot(ta.rsi(close, length), { title: "RSI", color: "violet" });
plot(upper, { title: "Overbought", color: "red" });
plot(lower, { title: "Oversold", color: "green" });
`,
  },
  {
    id: "macd",
    name: "MACD",
    source: `// MACD in its own pane: the histogram, the MACD line and its signal line.
indicator({ name: "MACD", overlay: false });

const fast = input.number("fast", 12, { title: "Fast length", min: 1 });
const slow = input.number("slow", 26, { title: "Slow length", min: 1 });
const signal = input.number("signal", 9, { title: "Signal length", min: 1 });

const m = ta.macd(close, fast, slow, signal);
plot(m.hist, { title: "Histogram", kind: "histogram", color: "default" });
plot(m.macd, { title: "MACD", color: "blue" });
plot(m.signal, { title: "Signal", color: "amber" });
`,
  },
  {
    id: "ema-cross",
    name: "EMA cross signals",
    source: `// Two moving averages; an arrow where the fast one crosses the slow one.
indicator({ name: "EMA cross", overlay: true });

const fastLength = input.number("fast", 9, { title: "Fast length", min: 1 });
const slowLength = input.number("slow", 21, { title: "Slow length", min: 1 });
const showLines = input.bool("lines", true, { title: "Show the lines" });

const fast = ta.ema(close, fastLength);
const slow = ta.ema(close, slowLength);
if (showLines) {
  plot(fast, { title: "Fast EMA", color: "blue" });
  plot(slow, { title: "Slow EMA", color: "amber" });
}

const up = ta.crossover(fast, slow);
const down = ta.crossunder(fast, slow);
for (let i = 0; i < close.length; i++) {
  if (up[i]) mark(i, { position: "below", shape: "arrowUp", color: "green", text: "Buy" });
  if (down[i]) mark(i, { position: "above", shape: "arrowDown", color: "red", text: "Sell" });
}
`,
  },
  CVD_TEMPLATE,
];

/** A new, unsaved script made from a template. */
export function scriptFromTemplate(t: ScriptTemplate, now = Date.now(), id = newScriptId()): ScriptFile {
  return toScriptFile({ id, name: t.name, source: t.source, createdAt: now, updatedAt: now });
}

/**
 * The saved script with this id, made from the template and saved the first
 * time. Later calls give back the saved one, with the trader's edits. A file
 * that can't be read throws (from loadScript) and is never overwritten.
 */
export async function ensureScript(
  storage: Pick<ScriptStorage, "loadScript" | "saveScript">,
  t: ScriptTemplate,
  id: string,
  now = Date.now(),
): Promise<ScriptFile> {
  const saved = await storage.loadScript(id);
  if (saved) return saved;
  const made = scriptFromTemplate(t, now, id);
  await storage.saveScript(made);
  return made;
}
