// Starting points for a new script, so the trader never faces a blank page.
// Written against the script API in src/indicators/prelude.ts. Those helper
// names are PROVISIONAL (Ander's product choice): a rename there means a
// rename here too. The tests run each template through the parser and, when
// the runner exists, through the runner.

import type { ScriptFile } from "../indicators/contract";
import { newScriptId, toScriptFile } from "./model";

export interface ScriptTemplate {
  id: string;
  name: string;
  source: string;
}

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
];

/** A new, unsaved script made from a template. */
export function scriptFromTemplate(t: ScriptTemplate, now = Date.now(), id = newScriptId()): ScriptFile {
  return toScriptFile({ id, name: t.name, source: t.source, createdAt: now, updatedAt: now });
}
