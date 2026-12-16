// The script-facing API: every name a script can use besides `ta`.
//
// PROVISIONAL NAMES. The helper names (indicator, input.number, plot, mark…)
// are Ander's product choice and may change; they are all defined in this one
// file, so a rename happens here (plus the templates and docs).
//
// Like ta.ts, the API is ONE self-contained factory, `createScriptApi`, so the
// sandbox can inject it as source text (`createScriptApi.toString()`). No
// imports or module-level helpers may be used inside it.
//
// What a script gets as globals:
//   time, open, high, low, close, volume   number arrays, oldest first
//   buyVolume                              volume bought by takers; volume − buyVolume was sold
//   ta                                     the helpers from ta.ts
//   indicator({ name, overlay })           name and placement (call once, optional)
//   input.number(id, default, { title, min, max, step })
//   input.bool(id, default, { title })
//   input.choice(id, default, options, { title })
//   input.color(id, default, { title })
//   plot(values, { title, color, pane, kind, id })   values: one per candle, or one number
//   mark(i, { position, shape, color, text })        i = candle index (0 = oldest)

import type { InputSpec, InputValue, IndicatorMeta, Marker, Plot } from "./contract";
import type { Ta } from "./ta";

/** The candle columns a script sees, oldest first. */
export interface ScriptData {
  time: number[];
  open: number[];
  high: number[];
  low: number[];
  close: number[];
  volume: number[];
  buyVolume: number[];
}

/** What a run collects before the host checks it. */
export interface ScriptOutput {
  meta: IndicatorMeta;
  plots: Plot[];
  markers: Marker[];
}

/** Caps on what one script may produce (the host checks them again). */
export const SCRIPT_CAPS = { plots: 64, markers: 10_000, inputs: 64, text: 200 };
export const MAX_PLOTS = SCRIPT_CAPS.plots;
export const MAX_MARKERS = SCRIPT_CAPS.markers;
export const MAX_INPUTS = SCRIPT_CAPS.inputs;
export const MAX_TEXT = SCRIPT_CAPS.text;

export function createScriptApi(
  ta: Ta,
  data: ScriptData,
  inputValues: Record<string, InputValue>,
  LIMITS: typeof SCRIPT_CAPS,
) {
  const PANES = ["price", "own"];
  const KINDS = ["line", "histogram"];
  const POSITIONS = ["above", "below"];
  const SHAPES = ["arrowUp", "arrowDown", "circle", "square"];
  const PALETTE = ["blue", "amber", "violet", "green", "red"];
  const len = data.time.length;
  const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

  let declared = false;
  let name = "Untitled script";
  let overlay = false;
  const inputs: InputSpec[] = [];
  const plots: Plot[] = [];
  const markers: Marker[] = [];

  const opts = (fn: string, o: unknown): Record<string, unknown> => {
    if (o === undefined) return {};
    if (o === null || typeof o !== "object" || Array.isArray(o)) {
      throw new TypeError(`${fn}: settings must be written as { name: value, ... }`);
    }
    return o as Record<string, unknown>;
  };

  const text = (fn: string, key: string, v: unknown, fallback: string): string => {
    if (v === undefined) return fallback;
    if (typeof v !== "string") throw new TypeError(`${fn}: ${key} must be text in quotes`);
    return v.slice(0, LIMITS.text);
  };

  const oneOf = (fn: string, key: string, v: unknown, allowed: string[], fallback: string): string => {
    if (v === undefined) return fallback;
    if (typeof v !== "string" || allowed.indexOf(v) < 0) {
      throw new RangeError(`${fn}: ${key} must be one of ${allowed.map((a) => `"${a}"`).join(", ")}`);
    }
    return v;
  };

  function indicator(o?: { name?: string; overlay?: boolean }) {
    if (declared) throw new Error("indicator(): call it only once");
    declared = true;
    const s = opts("indicator()", o);
    name = text("indicator()", "name", s.name, name) || name;
    if (s.overlay !== undefined) {
      if (typeof s.overlay !== "boolean") throw new TypeError("indicator(): overlay must be true or false");
      overlay = s.overlay;
    }
  }

  function declare(fn: string, id: unknown): string {
    if (typeof id !== "string" || id === "") throw new TypeError(`${fn}: the first value must be a name in quotes, like "length"`);
    if (id.length > LIMITS.text) throw new RangeError(`${fn}: the name is too long`);
    for (let i = 0; i < inputs.length; i++) {
      if (inputs[i].id === id) throw new Error(`${fn}: a setting named "${id}" already exists`);
    }
    if (inputs.length >= LIMITS.inputs) throw new RangeError(`${fn}: too many settings (at most ${LIMITS.inputs})`);
    return id;
  }

  const given = (id: string): InputValue | undefined => (own(inputValues, id) ? inputValues[id] : undefined);

  const input = {
    number(id: string, def: number, o?: { title?: string; min?: number; max?: number; step?: number }): number {
      const fn = "input.number()";
      declare(fn, id);
      if (typeof def !== "number" || def !== def) throw new TypeError(`${fn}: the default must be a number`);
      const s = opts(fn, o);
      const spec: Extract<InputSpec, { type: "number" }> = { id, title: text(fn, "title", s.title, id), type: "number", default: def };
      for (const k of ["min", "max", "step"] as const) {
        const v = s[k];
        if (v === undefined) continue;
        if (typeof v !== "number" || v !== v) throw new TypeError(`${fn}: ${k} must be a number`);
        spec[k] = v;
      }
      inputs.push(spec);
      const g = given(id);
      let value = typeof g === "number" && g === g ? g : def;
      if (spec.min !== undefined && value < spec.min) value = spec.min;
      if (spec.max !== undefined && value > spec.max) value = spec.max;
      return value;
    },
    bool(id: string, def: boolean, o?: { title?: string }): boolean {
      const fn = "input.bool()";
      declare(fn, id);
      if (typeof def !== "boolean") throw new TypeError(`${fn}: the default must be true or false`);
      const s = opts(fn, o);
      inputs.push({ id, title: text(fn, "title", s.title, id), type: "bool", default: def });
      const g = given(id);
      return typeof g === "boolean" ? g : def;
    },
    choice(id: string, def: string, options: string[], o?: { title?: string }): string {
      const fn = "input.choice()";
      declare(fn, id);
      if (!Array.isArray(options) || options.length === 0 || options.some((x) => typeof x !== "string")) {
        throw new TypeError(`${fn}: the options must be a list of text, like ["SMA", "EMA"]`);
      }
      if (typeof def !== "string" || options.indexOf(def) < 0) throw new RangeError(`${fn}: the default must be one of the options`);
      const s = opts(fn, o);
      inputs.push({ id, title: text(fn, "title", s.title, id), type: "choice", default: def, options: options.slice(0, LIMITS.inputs) });
      const g = given(id);
      return typeof g === "string" && options.indexOf(g) >= 0 ? g : def;
    },
    color(id: string, def: string, o?: { title?: string }): string {
      const fn = "input.color()";
      declare(fn, id);
      if (typeof def !== "string" || def === "") throw new TypeError(`${fn}: the default must be a colour in quotes, like "blue"`);
      const s = opts(fn, o);
      inputs.push({ id, title: text(fn, "title", s.title, id), type: "color", default: def.slice(0, LIMITS.text) });
      const g = given(id);
      return typeof g === "string" && g !== "" ? g.slice(0, LIMITS.text) : def;
    },
  };

  function plot(
    values: ArrayLike<unknown> | number,
    o?: { title?: string; color?: string; pane?: "price" | "own"; kind?: "line" | "histogram"; id?: string },
  ): string {
    const fn = "plot()";
    if (plots.length >= LIMITS.plots) throw new RangeError(`${fn}: too many plots (at most ${LIMITS.plots})`);
    const out: (number | null)[] = new Array(len);
    if (typeof values === "number") {
      const v = values === values && values !== Infinity && values !== -Infinity ? values : null;
      for (let i = 0; i < len; i++) out[i] = v;
    } else {
      if (values === null || typeof values !== "object" || typeof values.length !== "number") {
        throw new TypeError(`${fn}: the first value must be a series (one value per candle) or a number`);
      }
      if (values.length !== len) {
        throw new RangeError(`${fn}: the series has ${values.length} values but there are ${len} candles`);
      }
      for (let i = 0; i < len; i++) {
        const v = values[i];
        if (v === null || v === undefined) out[i] = null;
        else if (typeof v !== "number") throw new TypeError(`${fn}: value ${i} is not a number`);
        else out[i] = v === v && v !== Infinity && v !== -Infinity ? v : null;
      }
    }
    const s = opts(fn, o);
    const n = plots.length;
    const id = text(fn, "id", s.id, `plot${n}`);
    for (let i = 0; i < plots.length; i++) {
      if (plots[i].id === id) throw new Error(`${fn}: a plot with id "${id}" already exists`);
    }
    plots.push({
      id,
      title: text(fn, "title", s.title, `Plot ${n + 1}`),
      pane: oneOf(fn, "pane", s.pane, PANES, overlay ? "price" : "own") as Plot["pane"],
      kind: oneOf(fn, "kind", s.kind, KINDS, "line") as Plot["kind"],
      color: text(fn, "color", s.color, PALETTE[n % PALETTE.length]),
      values: out,
    });
    return id;
  }

  function mark(i: number, o?: { position?: "above" | "below"; shape?: Marker["shape"]; color?: string; text?: string }) {
    const fn = "mark()";
    if (typeof i !== "number" || !Number.isInteger(i) || i < 0 || i >= len) {
      throw new RangeError(`${fn}: the first value must be a candle index from 0 to ${len - 1} (got ${String(i)})`);
    }
    if (markers.length >= LIMITS.markers) throw new RangeError(`${fn}: too many markers (at most ${LIMITS.markers})`);
    const s = opts(fn, o);
    const position = oneOf(fn, "position", s.position, POSITIONS, "above") as Marker["position"];
    const m: Marker = {
      time: data.time[i],
      position,
      shape: oneOf(fn, "shape", s.shape, SHAPES, position === "above" ? "arrowDown" : "arrowUp") as Marker["shape"],
      color: text(fn, "color", s.color, "blue"),
    };
    if (s.text !== undefined) m.text = text(fn, "text", s.text, "");
    markers.push(m);
  }

  // Scripts see "no value yet" as NaN, never null: in JavaScript `null < 30` is
  // true, so `if (rsi[i] < 30)` would fire on every warm-up candle. NaN compares
  // false both ways. plot() turns NaN back into null at the boundary.
  const toNaN = (v: unknown): unknown => {
    if (Array.isArray(v)) {
      const out = new Array(v.length);
      for (let i = 0; i < v.length; i++) out[i] = v[i] === null ? NaN : v[i];
      return out;
    }
    if (v !== null && typeof v === "object") {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v)) o[k] = toNaN((v as Record<string, unknown>)[k]);
      return o;
    }
    return v;
  };
  const scriptTa: Record<string, unknown> = {};
  for (const k of Object.keys(ta)) {
    const f = (ta as unknown as Record<string, unknown>)[k];
    scriptTa[k] = typeof f === "function" ? (...args: unknown[]) => toNaN((f as (...a: unknown[]) => unknown)(...args)) : f;
  }

  function collect(): ScriptOutput {
    return { meta: { name, overlay, inputs }, plots, markers };
  }

  return {
    globals: {
      time: data.time,
      open: data.open,
      high: data.high,
      low: data.low,
      close: data.close,
      volume: data.volume,
      buyVolume: data.buyVolume,
      ta: scriptTa,
      indicator,
      input,
      plot,
      mark,
    },
    collect,
  };
}
