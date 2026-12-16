// Script files and the script store: what the trader would see as saved
// files, lists and errors. Storage is an in-memory map, like the engine tests.

import { afterAll, describe, expect, it } from "vitest";
import type { ScriptFile } from "../indicators/contract";
import type { Candle } from "../data/source";
import { createIndicatorRunner } from "../indicators/runner";
import { parseIndicatorUses, parseScriptFile, scriptFileJson, toScriptFile, UNTITLED } from "./model";
import { createScriptStore, importScript, scriptFileName, type ListableStorage } from "./store";
import { CVD_SCRIPT_ID, CVD_TEMPLATE, ensureScript, scriptFromTemplate, TEMPLATES } from "./templates";

function memoryDisk(): ListableStorage & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    getItem: (k) => files.get(k) ?? null,
    setItem: (k, v) => void files.set(k, v),
    removeItem: (k) => void files.delete(k),
    key: (i) => [...files.keys()][i] ?? null,
    get length() {
      return files.size;
    },
  };
}

const script = (id: string, name = "My EMA", updatedAt = 1000): ScriptFile =>
  toScriptFile({ id, name, source: 'indicator({ name: "x" });\nplot(close);', createdAt: 500, updatedAt });

describe("script file", () => {
  it("round-trips through JSON unchanged", () => {
    const s = script("a1");
    const r = parseScriptFile(scriptFileJson(s));
    expect(r).toEqual({ ok: true, script: s });
  });

  it("refuses what is not JSON, not a script, or has no code", () => {
    expect(parseScriptFile("{ nope")).toEqual({ ok: false, error: "Not a JSON file." });
    expect(parseScriptFile("[1,2]")).toMatchObject({ ok: false, error: "Not a script file." });
    expect(parseScriptFile(JSON.stringify({ format: "teaktree-drawings", version: 1 }))).toMatchObject({
      ok: false,
      error: "Not a teaktree script file.",
    });
    const noSource = { ...script("a1"), source: undefined };
    expect(parseScriptFile(JSON.stringify(noSource))).toMatchObject({ ok: false, error: "The script has no code." });
  });

  it("refuses a file from a newer version with a clear message", () => {
    const r = parseScriptFile(JSON.stringify({ ...script("a1"), version: 2 }));
    expect(r).toEqual({ ok: false, error: "This file was made by a newer version of teaktree terminal." });
  });

  it("refuses an id that could escape the scripts folder", () => {
    for (const id of ["../evil", "C:\\x", "", "a/b", "x".repeat(65)]) {
      expect(parseScriptFile(JSON.stringify({ ...script("a1"), id })).ok).toBe(false);
    }
  });

  it("fills a missing name and dates instead of refusing the file", () => {
    const r = parseScriptFile(JSON.stringify({ format: "teaktree-script", version: 1, id: "a1", source: "plot(close);" }));
    expect(r).toEqual({
      ok: true,
      script: { format: "teaktree-script", version: 1, id: "a1", name: UNTITLED, source: "plot(close);", createdAt: 0, updatedAt: 0 },
    });
  });
});

describe("script store", () => {
  it("save, list, load and remove", async () => {
    const store = createScriptStore(memoryDisk());
    await store.save(script("a1", "Older", 1000));
    await store.save(script("b2", "Newer", 2000));
    expect(await store.list()).toEqual({
      scripts: [
        { id: "b2", name: "Newer", updatedAt: 2000 },
        { id: "a1", name: "Older", updatedAt: 1000 },
      ],
      broken: [],
    });
    expect(await store.load("a1")).toEqual(script("a1", "Older", 1000));
    await store.remove("a1");
    expect((await store.list()).scripts.map((s) => s.id)).toEqual(["b2"]);
    expect(await store.load("a1")).toBeNull();
    await store.remove("a1"); // removing twice is not an error
  });

  it("an unreadable script is an error, not null, so it is never overwritten by accident", async () => {
    const disk = memoryDisk();
    disk.files.set("teaktree.script.a1", "{ not json");
    await expect(createScriptStore(disk).load("a1")).rejects.toThrow("could not be read");
  });

  it("only lists its own files, next to drawings, ideas and settings", async () => {
    const disk = memoryDisk();
    disk.files.set("teaktree.settings", "{}");
    disk.files.set("teaktree.drawings.BTCUSDT", "{}");
    disk.files.set("teaktree.idea.x1", "{}");
    const store = createScriptStore(disk);
    await store.save(script("a1"));
    expect(await store.list()).toEqual({ scripts: [{ id: "a1", name: "My EMA", updatedAt: 1000 }], broken: [] });
  });

  it("saving again replaces the script and keeps one list entry", async () => {
    const store = createScriptStore(memoryDisk());
    await store.save(script("a1", "First", 1000));
    await store.save(script("a1", "Renamed", 3000));
    expect((await store.list()).scripts).toEqual([{ id: "a1", name: "Renamed", updatedAt: 3000 }]);
  });

  it("an empty store lists nothing, and removing the last script leaves no files", async () => {
    const disk = memoryDisk();
    const store = createScriptStore(disk);
    expect(await store.list()).toEqual({ scripts: [], broken: [] });
    await store.save(script("a1"));
    await store.remove("a1");
    expect(disk.files.size).toBe(0);
  });

  it("a broken script is skipped and reported; the others still list and load", async () => {
    const disk = memoryDisk();
    const store = createScriptStore(disk);
    await store.save(script("a1", "Good"));
    await store.save(script("b2", "Will break"));
    await store.save(script("c3", "Too new"));
    disk.files.set("teaktree.script.b2", "{ not json");
    disk.files.set("teaktree.script.c3", JSON.stringify({ ...script("c3"), version: 9 }));
    const list = await store.list();
    expect(list.scripts.map((s) => s.id)).toEqual(["a1"]);
    expect(list.broken).toEqual([
      { id: "b2", error: "Not a JSON file." },
      { id: "c3", error: "This file was made by a newer version of teaktree terminal." },
    ]);
    expect((await store.load("a1"))?.name).toBe("Good");
    // The broken file is left alone, never overwritten or deleted.
    expect(disk.files.get("teaktree.script.b2")).toBe("{ not json");
  });

  it("refuses an unsafe id on every command", async () => {
    const store = createScriptStore(memoryDisk());
    await expect(store.save(script("../x"))).rejects.toThrow("Not a valid script id");
    await expect(store.load("../x")).rejects.toThrow("Not a valid script id");
    await expect(store.remove("../x")).rejects.toThrow("Not a valid script id");
  });

  it("a stored key that is not a valid id is reported, not loaded", async () => {
    const disk = memoryDisk();
    disk.files.set("teaktree.script.../evil", JSON.stringify(script("a1")));
    expect((await createScriptStore(disk).list()).broken).toEqual([
      { id: "../evil", error: "The file name is not a valid script id." },
    ]);
  });
});

describe("import and export", () => {
  it("an import is a new copy with a fresh id and today's dates", () => {
    const r = importScript(scriptFileJson(script("a1", "Shared")), 9000, "fresh-id");
    expect(r).toEqual({ ok: true, script: { ...script("a1", "Shared"), id: "fresh-id", createdAt: 9000, updatedAt: 9000 } });
  });

  it("an import from a newer version is refused", () => {
    expect(importScript(JSON.stringify({ ...script("a1"), version: 2 })).ok).toBe(false);
  });

  it("exported file names are safe on every system", () => {
    expect(scriptFileName("EMA cross / 9:21")).toBe("ema-cross-9-21.teaktree-script.json");
    expect(scriptFileName("???")).toBe("script.teaktree-script.json");
  });
});

describe("indicators on a chart (settings file)", () => {
  it("keeps good entries, drops bad ones one by one", () => {
    expect(
      parseIndicatorUses([
        { scriptId: "a1", inputs: { length: 14, on: true, src: "close", bad: { x: 1 }, nan: null }, visible: false },
        { scriptId: "../x", inputs: {} },
        { scriptId: "a1", inputs: { length: 99 } },
        "nope",
        { scriptId: "b2" },
      ]),
    ).toEqual([
      { scriptId: "a1", inputs: { length: 14, on: true, src: "close" }, visible: false },
      { scriptId: "b2", inputs: {}, visible: true },
    ]);
  });

  it("old entries without a pane stay without one (the script decides, as before)", () => {
    const [u] = parseIndicatorUses([{ scriptId: "a1", inputs: {}, visible: true }]);
    expect(u).toEqual({ scriptId: "a1", inputs: {}, visible: true });
    expect("pane" in u).toBe(false);
  });

  it("keeps a good pane name, drops a bad one but keeps the indicator", () => {
    expect(
      parseIndicatorUses([
        { scriptId: "a1", inputs: {}, pane: "price" },
        { scriptId: "b2", inputs: {}, pane: "p1" },
        { scriptId: "c3", inputs: {}, pane: "../../etc" },
        { scriptId: "d4", inputs: {}, pane: 3 },
        { scriptId: "e5", inputs: {}, pane: "" },
      ]),
    ).toEqual([
      { scriptId: "a1", inputs: {}, visible: true, pane: "price" },
      { scriptId: "b2", inputs: {}, visible: true, pane: "p1" },
      { scriptId: "c3", inputs: {}, visible: true },
      { scriptId: "d4", inputs: {}, visible: true },
      { scriptId: "e5", inputs: {}, visible: true },
    ]);
  });

  it("anything that is not a list means no indicators", () => {
    expect(parseIndicatorUses(undefined)).toEqual([]);
    expect(parseIndicatorUses({ scriptId: "a1" })).toEqual([]);
  });
});

describe("templates", () => {
  const runner = createIndicatorRunner();
  afterAll(() => runner.dispose());

  it("includes moving average, RSI, MACD, cross signals and CVD", () => {
    expect(TEMPLATES.map((t) => t.name)).toEqual(["Moving average (EMA)", "RSI", "MACD", "EMA cross signals", "CVD"]);
  });

  it("each makes a valid script file that declares an indicator", () => {
    for (const t of TEMPLATES) {
      const s = scriptFromTemplate(t, 100, `tpl-${t.id}`);
      expect(s.source.trim()).not.toBe("");
      expect(s.source).toContain("indicator(");
      expect(parseScriptFile(scriptFileJson(s))).toEqual({ ok: true, script: s });
    }
  });

  // Runs each template through the real indicator runner (seam 3), so a
  // rename of a script helper breaks this test, not the trader's first script.
  it("each runs in the indicator runner and draws what it promises", async () => {
    const n = 120;
    const candles: Candle[] = Array.from({ length: n }, (_, i) => {
      const c = 100 + 10 * Math.sin(i / 6) + i * 0.05;
      return { time: 1_700_000_000 + i * 3600, open: c, high: c + 1, low: c - 1, close: c, volume: 1, buyVolume: 0.5 };
    });
    const out: Record<string, Extract<Awaited<ReturnType<typeof runner.run>>, { ok: true }>> = {};
    for (const t of TEMPLATES) {
      const r = await runner.run(t.source, candles, {});
      if (!r.ok) throw new Error(`${t.name}: ${r.error.kind} on line ${r.error.line}: ${r.error.message}`);
      out[t.id] = r;
    }
    expect(out.ema.meta.overlay).toBe(true);
    expect(out.ema.plots.map((p) => [p.pane, p.color])).toEqual([["price", "blue"]]);
    expect(out.rsi.meta.overlay).toBe(false);
    expect(out.rsi.plots.map((p) => [p.title, p.pane])).toEqual([
      ["RSI", "own"],
      ["Overbought", "own"],
      ["Oversold", "own"],
    ]);
    expect(out.rsi.plots[1].values.every((v) => v === 70)).toBe(true);
    expect(out.macd.plots.map((p) => [p.kind, p.pane])).toEqual([
      ["histogram", "own"],
      ["line", "own"],
      ["line", "own"],
    ]);
    expect(out["ema-cross"].markers.length).toBeGreaterThan(0);
    for (const r of Object.values(out)) {
      expect(r.meta.inputs.length).toBeGreaterThan(0);
      for (const p of r.plots) expect(p.values).toHaveLength(n);
    }
    // A setting changes the result: turning the lines off leaves only the markers.
    const noLines = await runner.run(TEMPLATES[3].source, candles, { lines: false });
    expect(noLines.ok && noLines.plots.length === 0 && noLines.markers.length > 0).toBe(true);
  });
});

describe("CVD", () => {
  const runner = createIndicatorRunner();
  afterAll(() => runner.dispose());

  const HOUR = 3600;
  const DAY = 86400;
  const MONDAY = 1_765_152_000; // Mon 8 Dec 2025 00:00 UTC
  /** Candles of `step` seconds from `start`, volume 10, taker buys as given. */
  const bars = (start: number, step: number, buys: number[]): Candle[] =>
    buys.map((b, i) => ({ time: start + i * step, open: 1, high: 1, low: 1, close: 1, volume: 10, buyVolume: b }));
  const cvd = async (candles: Candle[], inputs = {}) => {
    const r = await runner.run(CVD_TEMPLATE.source, candles, inputs);
    if (!r.ok) throw new Error(`${r.error.kind} on line ${r.error.line}: ${r.error.message}`);
    return r;
  };
  const line = (r: Awaited<ReturnType<typeof cvd>>) => r.plots.find((p) => p.id === "cvd")!.values;

  // Taker buys 7, 2, 6, 9, 1 of 10 each: deltas +4, -6, +2, +8, -8.
  const BUYS = [7, 2, 6, 9, 1];

  it("adds up each candle's delta and starts again each UTC day on 1h; a day that began before the first candle is blank", async () => {
    const r = await cvd(bars(MONDAY + 22 * HOUR, HOUR, BUYS)); // Mon 22:00 .. Tue 02:00
    expect(r.meta.overlay).toBe(false);
    expect(line(r)).toEqual([null, null, 2, 10, 2]);
  });

  it("never starts again on 4h and longer, unless asked", async () => {
    const four = bars(MONDAY + 16 * HOUR, 4 * HOUR, BUYS); // Mon 16:00 .. Tue 08:00
    expect(line(await cvd(four))).toEqual([4, -2, 0, 8, 0]);
    expect(line(await cvd(four, { reset: "day" }))).toEqual([null, null, 2, 10, 2]);
  });

  it("'none' adds up from the first candle; 'week' starts again on Monday 00:00 UTC", async () => {
    expect(line(await cvd(bars(MONDAY + 22 * HOUR, HOUR, BUYS), { reset: "none" }))).toEqual([4, -2, 0, 8, 0]);
    const days = bars(MONDAY - 2 * DAY, DAY, BUYS); // Sat .. Wed
    expect(line(await cvd(days, { reset: "week" }))).toEqual([null, null, 2, 10, 2]);
  });

  it("with no day start loaded at all, adds up from the first candle rather than show nothing", async () => {
    expect(line(await cvd(bars(MONDAY + 10 * HOUR, HOUR, BUYS)))).toEqual([4, -2, 0, 8, 0]);
  });

  it("older candles loading on scroll-back never change a value already shown (day and week)", async () => {
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const all = bars(MONDAY - 9 * DAY, HOUR, Array.from({ length: 24 * 20 }, () => Math.round(rnd() * 100) / 10));
    for (const reset of ["auto", "day", "week"]) {
      const page = all.slice(-300); // the first page starts mid-day and mid-week
      const before = line(await cvd(page, { reset }));
      const after = line(await cvd(all, { reset })).slice(-300);
      const shown = before.flatMap((v, i) => (v === null ? [] : [i]));
      expect(shown.length).toBeGreaterThan(100);
      expect(before[0]).toBeNull();
      for (const i of shown) expect(after[i]).toBe(before[i]);
    }
  });

  it("delta columns: buying above zero, selling below, on request", async () => {
    const r = await cvd(bars(MONDAY, HOUR, BUYS), { delta: true });
    expect(r.plots.map((p) => [p.id, p.kind])).toEqual([
      ["buying", "histogram"],
      ["selling", "histogram"],
      ["cvd", "line"],
    ]);
    expect(r.plots[0].values).toEqual([4, null, 2, 8, null]);
    expect(r.plots[1].values).toEqual([null, -6, null, null, -8]);
    expect((await cvd(bars(MONDAY, HOUR, BUYS))).plots.map((p) => p.id)).toEqual(["cvd"]);
  });
});

describe("Add CVD", () => {
  it("saves the CVD script the first time, then reuses it with the trader's edits", async () => {
    const store = createScriptStore(memoryDisk());
    const storage = { loadScript: store.load, saveScript: store.save };
    const first = await ensureScript(storage, CVD_TEMPLATE, CVD_SCRIPT_ID, 100);
    expect(first).toMatchObject({ id: CVD_SCRIPT_ID, name: "CVD", source: CVD_TEMPLATE.source });
    await store.save({ ...first, source: `${first.source}// mine\n`, updatedAt: 200 });
    expect((await ensureScript(storage, CVD_TEMPLATE, CVD_SCRIPT_ID, 300)).source).toContain("// mine");
    expect((await store.list()).scripts).toHaveLength(1);
  });

  it("an unreadable CVD file is an error, and is left as it was", async () => {
    const disk = memoryDisk();
    const store = createScriptStore(disk);
    disk.files.set(`teaktree.script.${CVD_SCRIPT_ID}`, "{ broken");
    await expect(ensureScript({ loadScript: store.load, saveScript: store.save }, CVD_TEMPLATE, CVD_SCRIPT_ID)).rejects.toThrow("could not be read");
    expect(disk.files.get(`teaktree.script.${CVD_SCRIPT_ID}`)).toBe("{ broken");
  });
});
