// The sandbox core: runs one script inside QuickJS (a small JavaScript engine
// compiled to WebAssembly). Synchronous; the worker (runner.worker.ts) wraps
// it so the screen never waits on it, and adds the hard stop.
//
// Why a script cannot reach anything: QuickJS starts with only the plain
// language (Math, JSON, arrays…). There is no fetch, WebSocket, XMLHttpRequest,
// timers, document, storage, files or module loader inside it, and nothing
// from the page is handed in except the candle numbers and the settings. The
// result comes back as JSON text and is checked here before anyone uses it.
//
// Each run gets a fresh QuickJS runtime (own memory, own globals), so nothing
// a script changes (Object.prototype, globals) survives to the next run. Limits:
// - time: an interrupt handler stops the script at limits.ms. Some single
//   built-in calls (a huge sort) do not check it; the worker's watchdog
//   terminates the whole worker for those.
// - memory: QuickJS's own allocator refuses past limits.memoryMb.
// - stack: 128 KB of QuickJS stack (about 740 nested calls). Measured in a
//   Chrome worker: 160 KB still works, 256 KB lets deep recursion overflow the
//   real WebAssembly stack first, which breaks the module (caught below, but
//   with no line number). 128 KB keeps a 2x margin.
// If the module itself breaks (WebAssembly error) or a run hit the memory
// limit, it is thrown away and a fresh one is loaded for the next run.

import {
  newQuickJSWASMModuleFromVariant,
  shouldInterruptAfterDeadline,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSSyncVariant,
  type QuickJSWASMModule,
} from "quickjs-emscripten-core";
import {
  DEFAULT_LIMITS,
  type IndicatorMeta,
  type InputSpec,
  type InputValue,
  type Marker,
  type Plot,
  type RunErrorKind,
  type RunLimits,
  type RunResult,
} from "./contract";
import { createScriptApi, MAX_INPUTS, MAX_MARKERS, MAX_PLOTS, MAX_TEXT, SCRIPT_CAPS } from "./prelude";
import { createTa } from "./ta";
import { COLUMNS } from "./runner";

/** File names QuickJS puts in stack traces; errors are reported at lines in SCRIPT_FILE. */
const SCRIPT_FILE = "script.js";
const PRELUDE_FILE = "teaktree-prelude.js";
const STACK_BYTES = 128 * 1024;

// Runs inside QuickJS first: builds ta and the script API from the very same
// source as the TypeScript modules, exposes them as globals, and returns the
// function that hands back the result as JSON text.
const BOOT = `(function () {
  var raw = globalThis.__ttCandles, settings = JSON.parse(globalThis.__ttInputs), n = globalThis.__ttCount;
  delete globalThis.__ttCandles; delete globalThis.__ttInputs; delete globalThis.__ttCount;
  var all = new Float64Array(raw), names = ${JSON.stringify(COLUMNS)}, data = {};
  for (var c = 0; c < names.length; c++) data[names[c]] = Array.from(all.subarray(c * n, (c + 1) * n));
  var ta = (${createTa.toString()})();
  var api = (${createScriptApi.toString()})(ta, data, settings, ${JSON.stringify(SCRIPT_CAPS)});
  for (var k in api.globals) globalThis[k] = api.globals[k];
  var stringify = JSON.stringify;
  return function () { return stringify(api.collect()); };
})()`;

export interface Sandbox {
  /** Runs one script on packed candles (see packCandles in runner.ts). Never rejects. */
  run(source: string, packed: Float64Array, inputs: Record<string, InputValue>, limits?: RunLimits): Promise<RunResult>;
}

/** Loads QuickJS once. `variant` says where its WebAssembly file comes from. */
export async function loadSandbox(variant: QuickJSSyncVariant): Promise<Sandbox> {
  let mod: QuickJSWASMModule | null = await newQuickJSWASMModuleFromVariant(variant);

  return {
    async run(source, packed, inputs, limits = DEFAULT_LIMITS) {
      try {
        if (!mod) mod = await newQuickJSWASMModuleFromVariant(variant);
        const { result, broken } = runOnce(mod, source, packed, inputs, limits);
        if (broken) mod = null;
        return result;
      } catch (e) {
        // A WebAssembly-level failure: this module can't be trusted any more.
        mod = null;
        if (/call stack/i.test(short(e))) return fail("runtime", "Too many nested function calls (stack overflow).");
        return fail("runtime", `The script stopped the sandbox (${short(e)}).`);
      }
    },
  };
}

function runOnce(
  mod: QuickJSWASMModule,
  source: string,
  packed: Float64Array,
  inputs: Record<string, InputValue>,
  limits: RunLimits,
): { result: RunResult; broken: boolean } {
  const count = packed.length / COLUMNS.length;
  if (!Number.isInteger(count)) return { result: fail("runtime", "Bad candle data."), broken: false };
  const ms = clampLimit(limits.ms, DEFAULT_LIMITS.ms);
  const memoryMb = clampLimit(limits.memoryMb, DEFAULT_LIMITS.memoryMb);

  const rt = mod.newRuntime();
  rt.setMemoryLimit(memoryMb * 1024 * 1024);
  rt.setMaxStackSize(STACK_BYTES);
  rt.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + ms));
  const vm = rt.newContext();
  let result: RunResult;
  let broken = false;
  try {
    result = execute(vm, source, packed, count, inputs, ms);
  } finally {
    try {
      vm.dispose();
      rt.dispose();
    } catch {
      broken = true;
    }
  }
  // A run that hit the memory limit leaves a large WebAssembly memory behind
  // (it never shrinks); start the next run on a fresh module to give it back.
  if (!result.ok && result.error.kind === "memory") broken = true;
  return { result, broken };
}

function execute(
  vm: QuickJSContext,
  source: string,
  packed: Float64Array,
  count: number,
  inputs: Record<string, InputValue>,
  ms: number,
): RunResult {
  const copy = packed.slice().buffer;
  for (const [name, handle] of [
    ["__ttCandles", vm.newArrayBuffer(copy)],
    ["__ttInputs", vm.newString(JSON.stringify(cleanInputs(inputs)))],
    ["__ttCount", vm.newNumber(count)],
  ] as const) {
    vm.setProp(vm.global, name, handle);
    handle.dispose();
  }

  const boot = vm.evalCode(BOOT, PRELUDE_FILE);
  if (boot.error) return fromError(vm, boot.error, ms, false);
  const collect = boot.value;
  try {
    const ran = vm.evalCode(source, SCRIPT_FILE);
    if (ran.error) return fromError(vm, ran.error, ms, true);
    ran.value.dispose();

    const out = vm.callFunction(collect, vm.undefined);
    if (out.error) return fromError(vm, out.error, ms, false);
    const json = vm.typeof(out.value) === "string" ? vm.getString(out.value) : null;
    out.value.dispose();
    if (json === null) return fail("runtime", "The script replaced a built-in that teaktree needs (JSON).");
    return checkOutput(json, packed.subarray(0, count));
  } finally {
    collect.dispose();
  }
}

interface DumpedError {
  name?: unknown;
  message?: unknown;
  stack?: unknown;
}

function fromError(vm: QuickJSContext, handle: QuickJSHandle, ms: number, fromScript: boolean): RunResult {
  let err: DumpedError;
  try {
    const d = vm.dump(handle);
    err = d && typeof d === "object" ? (d as DumpedError) : { message: d };
  } catch {
    err = { message: "unknown error" };
  } finally {
    handle.dispose();
  }
  const name = typeof err.name === "string" ? err.name : "";
  const message = typeof err.message === "string" ? err.message : String(err.message ?? "unknown error");
  const stack = typeof err.stack === "string" ? err.stack : "";
  const line = scriptLine(stack);

  if (name === "InternalError" && message === "interrupted") {
    return fail("timeout", `The script ran longer than ${ms} ms and was stopped.`);
  }
  if (name === "InternalError" && message === "out of memory") {
    return fail("memory", "The script used more memory than allowed and was stopped.", line);
  }
  if (name === "InternalError" && message === "stack overflow") {
    return fail("runtime", "Too many nested function calls (stack overflow).", line);
  }
  // A parse error's first stack line is the bare position "at script.js:L:C";
  // a SyntaxError thrown while running (JSON.parse, new RegExp) has a caller frame.
  const parseError = fromScript && name === "SyntaxError" && /^\s*at script\.js:\d+/.test(stack);
  if (parseError) return fail("syntax", `${name}: ${message}`, line);
  // Errors raised by the teaktree helpers already read as plain sentences.
  const fromHelper = /^\s*at [^\n]*\(teaktree-prelude\.js/.test(stack);
  return fail("runtime", fromHelper || !name ? message : `${name}: ${message}`, line);
}

/** The first line number in the user's script found in a QuickJS stack. */
function scriptLine(stack: string): number | undefined {
  const m = /(?:\(|at )script\.js:(\d+)/.exec(stack);
  return m ? Number(m[1]) : undefined;
}

function fail(kind: RunErrorKind, message: string, line?: number): RunResult {
  return { ok: false, error: line === undefined ? { kind, message } : { kind, message, line } };
}

function short(e: unknown): string {
  return (e instanceof Error ? e.message : String(e)).slice(0, 120);
}

function clampLimit(v: number, fallback: number): number {
  return typeof v === "number" && v > 0 && Number.isFinite(v) ? v : fallback;
}

function cleanInputs(inputs: Record<string, InputValue>): Record<string, InputValue> {
  const out: Record<string, InputValue> = {};
  if (!inputs || typeof inputs !== "object") return out;
  for (const [k, v] of Object.entries(inputs)) {
    if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") out[k] = v;
  }
  return out;
}

// ---- checking what came back --------------------------------------------
// The script can tamper with anything inside its own sandbox (even the helpers),
// so the host trusts nothing: every field is checked, sizes are capped.

const bad = (what: string): RunResult => fail("runtime", `The script returned something teaktree can't use (${what}).`);
const isStr = (v: unknown, max = MAX_TEXT): v is string => typeof v === "string" && v.length <= max;
const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);

function checkOutput(json: string, times: Float64Array): RunResult {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return bad("not valid JSON");
  }
  if (!isObj(raw) || !isObj(raw.meta) || !Array.isArray(raw.plots) || !Array.isArray(raw.markers)) return bad("shape");

  const m = raw.meta;
  if (!isStr(m.name) || typeof m.overlay !== "boolean" || !Array.isArray(m.inputs) || m.inputs.length > MAX_INPUTS) {
    return bad("indicator settings");
  }
  const inputs: InputSpec[] = [];
  for (const s of m.inputs) {
    const spec = checkInput(s);
    if (!spec) return bad("a setting");
    inputs.push(spec);
  }
  const meta: IndicatorMeta = { name: m.name, overlay: m.overlay, inputs };

  if (raw.plots.length > MAX_PLOTS) return bad("too many plots");
  const plots: Plot[] = [];
  for (const p of raw.plots) {
    if (!isObj(p) || !isStr(p.id) || !isStr(p.title) || !isStr(p.color)) return bad("a plot");
    if ((p.pane !== "price" && p.pane !== "own") || (p.kind !== "line" && p.kind !== "histogram")) return bad("a plot");
    if (!Array.isArray(p.values) || p.values.length !== times.length) return bad("a plot's length");
    const values: (number | null)[] = new Array(p.values.length);
    for (let i = 0; i < p.values.length; i++) {
      const v = p.values[i];
      if (v === null) values[i] = null;
      else if (typeof v === "number" && Number.isFinite(v)) values[i] = v;
      else return bad("a plot value");
    }
    plots.push({ id: p.id, title: p.title, pane: p.pane, kind: p.kind, color: p.color, values });
  }

  if (raw.markers.length > MAX_MARKERS) return bad("too many markers");
  const known = new Set<number>(times);
  const markers: Marker[] = [];
  for (const k of raw.markers) {
    if (!isObj(k) || typeof k.time !== "number" || !isStr(k.color)) return bad("a marker");
    if (!known.has(k.time)) return fail("runtime", "A marker isn't on a candle (the script changed `time`).");
    if (k.position !== "above" && k.position !== "below") return bad("a marker");
    if (k.shape !== "arrowUp" && k.shape !== "arrowDown" && k.shape !== "circle" && k.shape !== "square") return bad("a marker");
    const marker: Marker = { time: k.time, position: k.position, shape: k.shape, color: k.color };
    if (k.text !== undefined) {
      if (!isStr(k.text)) return bad("a marker");
      marker.text = k.text;
    }
    markers.push(marker);
  }
  return { ok: true, meta, plots, markers };
}

function checkInput(s: unknown): InputSpec | null {
  if (!isObj(s) || !isStr(s.id) || s.id === "" || !isStr(s.title)) return null;
  const { id, title } = s;
  switch (s.type) {
    case "number": {
      if (typeof s.default !== "number" || !Number.isFinite(s.default)) return null;
      const spec: InputSpec = { id, title, type: "number", default: s.default };
      for (const k of ["min", "max", "step"] as const) {
        const v = s[k];
        if (v === undefined) continue;
        if (typeof v !== "number" || !Number.isFinite(v)) return null;
        spec[k] = v;
      }
      return spec;
    }
    case "bool":
      return typeof s.default === "boolean" ? { id, title, type: "bool", default: s.default } : null;
    case "choice": {
      const o = s.options;
      if (!Array.isArray(o) || o.length === 0 || o.length > MAX_INPUTS || !o.every((x) => isStr(x))) return null;
      if (!isStr(s.default) || !o.includes(s.default)) return null;
      return { id, title, type: "choice", default: s.default, options: o as string[] };
    }
    case "color":
      return isStr(s.default) ? { id, title, type: "color", default: s.default } : null;
    default:
      return null;
  }
}
