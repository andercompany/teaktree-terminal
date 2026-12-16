// Runner tests at seam 3. Under Node there is no Web Worker, so these drive the
// same QuickJS sandbox in-process (createIndicatorRunner's fallback). The
// worker-only parts (watchdog kill, screen never freezes) are checked in
// headless Chrome; see the phase 4 notes in the plan.
import { afterAll, describe, expect, it } from "vitest";
import type { Candle } from "../data/source";
import { DEFAULT_LIMITS, type RunResult } from "./contract";
import fixture from "./fixtures/talib-golden.json";
import { MAX_MARKERS, MAX_PLOTS, SCRIPT_CAPS, createScriptApi } from "./prelude";
import { createIndicatorRunner } from "./runner";

const runner = createIndicatorRunner();
afterAll(() => runner.dispose());

// TA-Lib's fixture has no taker split; half the volume stands in for it.
const golden: Candle[] = fixture.candles.map((c) => ({ ...c, buyVolume: c.volume / 2 }));
const small = golden.slice(0, 50);

function series(n: number): Candle[] {
  let p = 100;
  let s = 1;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const out: Candle[] = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    p = p * (1 + (rnd() - 0.5) * 0.02);
    const v = rnd() * 100;
    out.push({ time: 1_700_000_000 + i * 60, open: o, high: Math.max(o, p) * 1.001, low: Math.min(o, p) * 0.999, close: p, volume: v, buyVolume: v / 2 });
  }
  return out;
}

function ok(r: RunResult) {
  if (!r.ok) throw new Error(`expected ok, got ${r.error.kind}: ${r.error.message} (line ${r.error.line})`);
  return r;
}
function err(r: RunResult) {
  if (r.ok) throw new Error("expected an error, got ok");
  return r.error;
}
const SANITY = "plot(close)";
async function nextRunWorks() {
  const r = ok(await runner.run(SANITY, small, {}));
  expect(r.plots[0].values[0]).toBe(small[0].close);
}

describe("scripts produce plots, markers and settings", () => {
  it("an EMA overlay", async () => {
    const src = `indicator({ name: "EMA 14", overlay: true });
const len = input.number("length", 14, { title: "Length", min: 1 });
plot(ta.ema(close, len), { title: "EMA", color: "blue" });`;
    const r = ok(await runner.run(src, golden, {}));
    expect(r.meta).toEqual({
      name: "EMA 14",
      overlay: true,
      inputs: [{ id: "length", title: "Length", type: "number", default: 14, min: 1 }],
    });
    expect(r.plots).toHaveLength(1);
    expect(r.plots[0]).toMatchObject({ id: "plot0", title: "EMA", pane: "price", kind: "line", color: "blue" });
    expect(r.plots[0].values).toHaveLength(golden.length);
    expect(r.markers).toEqual([]);
  });

  it("inputs passed to run() override the defaults; bad ones fall back", async () => {
    const src = `const n = input.number("n", 14, { min: 2, max: 50 });
const b = input.bool("b", false);
const c = input.choice("c", "SMA", ["SMA", "EMA"], { title: "Kind" });
const col = input.color("col", "red");
plot(n); plot(b ? 1 : 0); plot(c === "EMA" ? 1 : 0, { color: col });`;
    const r = ok(await runner.run(src, small, { n: 99, b: true, c: "EMA", col: "#00ff00" }));
    expect(r.plots.map((p) => p.values[0])).toEqual([50, 1, 1]); // 99 clamped to max 50
    expect(r.plots[2].color).toBe("#00ff00");
    expect(r.meta.inputs.map((i) => i.type)).toEqual(["number", "bool", "choice", "color"]);
    expect(r.meta.inputs[2]).toEqual({ id: "c", title: "Kind", type: "choice", default: "SMA", options: ["SMA", "EMA"] });
    const d = ok(await runner.run(src, small, { n: "x", b: 3, c: "WMA" }));
    expect(d.plots.map((p) => p.values[0])).toEqual([14, 0, 0]);
  });

  it("an oscillator in its own pane, with crossover markers", async () => {
    const src = `indicator({ name: "RSI" });
const r = ta.rsi(close, 14);
plot(r, { title: "RSI" });
plot(70, { title: "Upper", color: "red" });
const up = ta.crossover(r, 30);
for (let i = 0; i < close.length; i++) if (up[i]) mark(i, { position: "below", color: "green", text: "buy" });`;
    const r = ok(await runner.run(src, golden, {}));
    expect(r.meta.overlay).toBe(false);
    expect(r.plots[0].pane).toBe("own");
    expect(r.plots[1].values.every((v) => v === 70)).toBe(true);
    expect(r.markers.length).toBeGreaterThan(0);
    const times = new Set(golden.map((c) => c.time));
    for (const m of r.markers) {
      expect(times.has(m.time)).toBe(true);
      expect(m).toMatchObject({ position: "below", shape: "arrowUp", color: "green", text: "buy" });
    }
  });

  it("MACD as histogram; the numbers inside the sandbox equal TA-Lib's", async () => {
    const src = `const m = ta.macd(close, 12, 26, 9);
plot(m.macd); plot(m.signal); plot(m.hist, { kind: "histogram" });
plot(ta.sma(close, 14)); plot(ta.ema(close, 14)); plot(ta.rsi(close, 14));`;
    const r = ok(await runner.run(src, golden, {}));
    const e = fixture.expected;
    const want = [e.macd_12_26_9.macd, e.macd_12_26_9.signal, e.macd_12_26_9.hist, e.sma_14, e.ema_14, e.rsi_14];
    expect(r.plots[2].kind).toBe("histogram");
    r.plots.forEach((p, k) => {
      p.values.forEach((v, i) => {
        const w = want[k][i];
        if (w === null) expect(v).toBeNull();
        else expect(Math.abs((v as number) - w)).toBeLessThanOrEqual(1e-9);
      });
    });
  });

  it("an empty script is fine; no candles is fine", async () => {
    expect(ok(await runner.run("", small, {}))).toMatchObject({ meta: { name: "Untitled script", overlay: false, inputs: [] }, plots: [] });
    expect(ok(await runner.run("plot(ta.ema(close, 3))", [], {})).plots[0].values).toEqual([]);
  });

  it("warm-up values are NaN inside scripts, so `rsi[i] < 30` never fires before the RSI exists", async () => {
    const src = `const r = ta.rsi(close, 14); const m = ta.macd(close);
      for (let i = 0; i < close.length; i++) if (r[i] < 1000) mark(i, { position: "below", shape: "circle", color: "red" });
      plot(r); plot([Number.isNaN(r[0]) ? 1 : 0, ...close.slice(1).map(() => 0)]); plot(m.hist);`;
    const res = ok(await runner.run(src, small, {}));
    expect(res.markers.length).toBe(small.length - 14); // RSI 14 first exists on candle 15
    expect(res.plots[0].values.slice(0, 14)).toEqual(new Array(14).fill(null)); // NaN back to null at the boundary
    expect(res.plots[1].values[0]).toBe(1);
    expect(res.plots[2].values[0]).toBeNull();
  });

  it("non-finite plot values become null", async () => {
    const r = ok(await runner.run("plot(close.map((c, i) => i === 0 ? NaN : i === 1 ? Infinity : c))", small, {}));
    expect(r.plots[0].values.slice(0, 3)).toEqual([null, null, small[2].close]);
  });

  it("the script API collects nothing until called", () => {
    const api = createScriptApi({} as never, { time: [], open: [], high: [], low: [], close: [], volume: [], buyVolume: [] }, {}, SCRIPT_CAPS);
    expect(api.collect()).toEqual({ meta: { name: "Untitled script", overlay: false, inputs: [] }, plots: [], markers: [] });
  });
});

describe("errors point at the user's line", () => {
  it("syntax error", async () => {
    const e = err(await runner.run('indicator({ name: "x" });\n\nconst a = ;\n', small, {}));
    expect(e.kind).toBe("syntax");
    expect(e.line).toBe(3);
    expect(e.message).toMatch(/^SyntaxError/);
    await nextRunWorks();
  });
  it("runtime error", async () => {
    const e = err(await runner.run("const a = 1;\nconst b = null;\n\nb.x = a;\n", small, {}));
    expect(e).toMatchObject({ kind: "runtime", line: 4 });
    expect(e.message).toMatch(/^TypeError/);
  });
  it("error inside a helper reports the script's calling line, in plain words", async () => {
    const e = err(await runner.run("// my RSI\nplot(ta.rsi(close, 0));", small, {}));
    expect(e).toEqual({ kind: "runtime", line: 2, message: "ta.rsi: length must be a whole number of 1 or more (got 0)" });
    const p = err(await runner.run("\n\nplot([1, 2, 3]);", small, {}));
    expect(p).toEqual({ kind: "runtime", line: 3, message: "plot(): the series has 3 values but there are 50 candles" });
  });
  it("an error inside the user's own function reports that function's line", async () => {
    const e = err(await runner.run("function f(x) {\n  return x.y.z;\n}\nf({});", small, {}));
    expect(e).toMatchObject({ kind: "runtime", line: 2 });
  });
  it("a SyntaxError thrown while running (JSON.parse) is a runtime error", async () => {
    const e = err(await runner.run('\nJSON.parse("{");', small, {}));
    expect(e).toMatchObject({ kind: "runtime", line: 2 });
  });
  it("throwing a plain value", async () => {
    expect(err(await runner.run('throw "boom"', small, {}))).toMatchObject({ kind: "runtime", message: "boom" });
  });
});

describe("hostile scripts", () => {
  const quick = { ms: 300, memoryMb: 32 };
  const cases: [string, string, "timeout" | "memory" | "runtime" | "ok"][] = [
    ["endless loop", "while (true) {}", "timeout"],
    ["endless loop that catches the stop", "for (;;) { try { while (true) {} } catch (e) {} }", "timeout"],
    ["fetch", 'fetch("https://example.com")', "runtime"],
    ["WebSocket", 'new WebSocket("wss://example.com")', "runtime"],
    ["XMLHttpRequest", "new XMLHttpRequest()", "runtime"],
    ["setTimeout", "setTimeout(() => {}, 0)", "runtime"],
    ["document", "globalThis.document.title", "runtime"],
    ["localStorage", 'localStorage.getItem("x")', "runtime"],
    ["Node require / process", 'require("fs") || process.exit(1)', "runtime"],
    ["QuickJS std/os modules", 'std.open("x", "w")', "runtime"],
    ["1 GB array", "new Array(2 ** 28).fill(1)", "memory"],
    ["1 GB ArrayBuffer", "new ArrayBuffer(2 ** 30)", "memory"],
    ["256 MB string", '"x".repeat(2 ** 28)', "memory"],
    ["string past the engine's maximum length", '"x".repeat(2 ** 31)', "runtime"],
    ["retained growth", "const k = []; for (;;) k.push(new Array(1e5).fill(1.5));", "memory"],
    ["deep recursion", "function f() { return f() + 1; }\nf();", "runtime"],
    ["dynamic import (no loader: never resolves, nothing loaded)", 'import("https://example.com/x.js"); plot(close)', "ok"],
  ];
  for (const [name, src, kind] of cases) {
    it(`${name} → ${kind}, and the next run works`, async () => {
      const t0 = performance.now();
      const r = await runner.run(src, small, {}, quick);
      const took = performance.now() - t0;
      if (kind === "ok") ok(r);
      else expect(err(r).kind).toBe(kind);
      if (kind === "timeout") {
        expect(took).toBeGreaterThanOrEqual(quick.ms - 5);
        expect(took).toBeLessThan(quick.ms + 500);
      }
      await nextRunWorks();
    });
  }

  it("network names are simply absent (message names them)", async () => {
    expect(err(await runner.run('fetch("https://example.com")', small, {})).message).toMatch(/fetch.*not defined/);
  });

  it("the script's global object holds no host APIs, even reached via the Function constructor", async () => {
    const src = `const g = (function () {}).constructor("return this")();
let names = [];
for (let o = g; o; o = Object.getPrototypeOf(o)) names = names.concat(Object.getOwnPropertyNames(o));
plot(close, { title: names.filter((k) => /fetch|xml|socket|document|window|process|require|timeout|interval|storage|indexeddb|worker|importscripts|navigator|location|std|os$/i.test(k)).join(",") || "none" });`;
    expect(ok(await runner.run(src, small, {})).plots[0].title).toBe("none");
  });

  it("prototype pollution does not leak to the next run or the host", async () => {
    ok(await runner.run('Object.prototype.polluted = "yes"; Array.prototype.map = null; globalThis.close = []; plot(1)', small, {}));
    const r = ok(await runner.run("plot(close.map((c) => c), { title: String(({}).polluted) })", small, {}));
    expect(r.plots[0].title).toBe("undefined");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("tampering with what goes back is caught by the host", async () => {
    const e = err(await runner.run('Object.defineProperty(Array.prototype, "toJSON", { value() { return "x"; } }); plot(close);', small, {}));
    expect(e.kind).toBe("runtime");
    expect(e.message).toMatch(/can't use/);
    const m = err(await runner.run("time[0] = 5; mark(0);", small, {}));
    expect(m.message).toMatch(/marker/i);
  });

  it("caps: too many plots, too many markers", async () => {
    const e = err(await runner.run(`for (let i = 0; i < ${MAX_PLOTS + 1}; i++) plot(i);`, small, {}));
    expect(e.message).toBe(`plot(): too many plots (at most ${MAX_PLOTS})`);
    const m = err(await runner.run(`for (let i = 0; i <= ${MAX_MARKERS}; i++) mark(i % close.length);`, small, {}));
    expect(m.message).toBe(`mark(): too many markers (at most ${MAX_MARKERS})`);
  });

  it("the default limits are 1 s and 64 MB", () => {
    expect(DEFAULT_LIMITS).toEqual({ ms: 1000, memoryMb: 64 });
  });
});

describe("speed", () => {
  it("EMA + RSI over 10,000 candles: median of 5 runs after 1 warm-up", async () => {
    const candles = series(10_000);
    const src = 'indicator({ name: "EMA+RSI" });\nplot(ta.ema(close, 14), { pane: "price" });\nplot(ta.rsi(close, 14));';
    ok(await runner.run(src, candles, {}));
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      ok(await runner.run(src, candles, {}));
      times.push(performance.now() - t0);
    }
    const median = [...times].sort((a, b) => a - b)[2];
    console.log(`[speed] EMA+RSI 10k candles, in-process QuickJS: median ${median.toFixed(1)} ms; runs ${times.map((t) => t.toFixed(1)).join(", ")}`);
    // Budget: one full recompute well inside a frame-free 250 ms on this machine class.
    expect(median).toBeLessThan(250);
  });
});

describe("candle columns", () => {
  it("scripts read buyVolume; a source that leaves it out gives no value, not 0", async () => {
    const three = small.slice(0, 3);
    expect(ok(await runner.run("plot(buyVolume)", three, {})).plots[0].values).toEqual(three.map((c) => c.buyVolume));
    const without = three.map(({ buyVolume: _, ...c }) => c) as unknown as Candle[];
    const r = ok(await runner.run("plot(buyVolume); plot(buyVolume.map((b) => (b < 1 ? 1 : 0)))", without, {}));
    expect(r.plots[0].values).toEqual([null, null, null]);
    expect(r.plots[1].values).toEqual([0, 0, 0]);
  });
});
