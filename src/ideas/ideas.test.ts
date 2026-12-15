// Trade ideas: the file format and the store, driven from outside with real
// JSON and an in-memory disk. The engine contract tests (engine.test.ts) will
// repeat the store cases through the engine commands.

import { describe, expect, it } from "vitest";
import { DEFAULT_STYLE, DEFAULT_TEXT_LOOK, parseDrawingsFile, toDrawingsFile, type Drawing } from "../drawings/model";
import {
  closeTab,
  duplicateIdea,
  editIdea,
  IDEA_VERSION,
  ideaForImport,
  migrateIdeaNote,
  newIdea,
  NO_TABS,
  openTab,
  parseIdeaFile,
  parseIdeaTabs,
  renameIdea,
  toIdeaFile,
  type TradeIdea,
} from "./model";
import { createIdeaStore, ideaFileName, type IdeaStorage } from "./store";

const T = 1_765_000_000;
const line = (id: string): Drawing => ({
  id,
  kind: "trendline",
  points: [
    { time: T - 36_000, price: 100 },
    { time: T, price: 120 },
  ],
  style: DEFAULT_STYLE,
});

const idea = (id: string, updatedAt = 1000, title?: string): TradeIdea => {
  const i = newIdea("BTCUSDT", "4h", "line", [line("a")], updatedAt, id);
  return title ? { ...i, title } : i;
};

function memoryDisk(): IdeaStorage & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    get length() {
      return files.size;
    },
    key: (i) => [...files.keys()][i] ?? null,
    getItem: (k) => files.get(k) ?? null,
    setItem: (k, v) => void files.set(k, v),
    removeItem: (k) => void files.delete(k),
  };
}

const fileOf = (i: TradeIdea) => JSON.stringify(toIdeaFile(i));

describe("ideas: file format", () => {
  it("round-trips every field", () => {
    const i = {
      ...idea("abc"),
      note: "Thesis: breakout.\nWrong if it closes below 95.",
      indicators: [{ scriptId: "ema", inputs: { length: 21, source: "close", show: true }, visible: false }],
    };
    const r = parseIdeaFile(fileOf(i));
    expect(r).toEqual({ ok: true, idea: i, skipped: 0 });
  });

  it("writes the teaktree-idea format, version 2", () => {
    expect(JSON.parse(fileOf(idea("abc")))).toMatchObject({ format: "teaktree-idea", version: 2, id: "abc", symbol: "BTCUSDT" });
  });

  it("refuses a file from a newer version with a clear message", () => {
    const r = parseIdeaFile(JSON.stringify({ ...toIdeaFile(idea("abc")), version: IDEA_VERSION + 1 }));
    expect(r).toEqual({ ok: false, error: "This file was made by a newer version of teaktree terminal." });
  });

  it("refuses non-JSON, other formats, and files with no id or symbol", () => {
    expect(parseIdeaFile("{ nope")).toEqual({ ok: false, error: "Not a JSON file." });
    expect(parseIdeaFile('{"format":"teaktree-drawings","version":2}')).toMatchObject({ ok: false, error: "Not a teaktree trade idea file." });
    expect(parseIdeaFile(JSON.stringify({ ...toIdeaFile(idea("abc")), symbol: "" }))).toMatchObject({ ok: false, error: "The file has no symbol." });
  });

  it("refuses an id that is not a safe file name", () => {
    for (const id of ["../../evil", "a/b", "", "x".repeat(65)]) {
      expect(parseIdeaFile(JSON.stringify({ ...toIdeaFile(idea("abc")), id }))).toMatchObject({ ok: false, error: "The file has no valid id." });
    }
  });

  it("skips a broken drawing and keeps the rest", () => {
    const raw = { ...toIdeaFile(idea("abc")), drawings: [line("a"), { id: "b", kind: "circle", points: [] }, line("c")] };
    const r = parseIdeaFile(JSON.stringify(raw));
    expect(r.ok && r.idea.drawings.map((d) => d.id)).toEqual(["a", "c"]);
    expect(r.ok && r.skipped).toBe(1);
  });

  it("skips a broken indicator, drops bad input values, defaults visible to true", () => {
    const raw = {
      ...toIdeaFile(idea("abc")),
      indicators: [{ scriptId: "" }, { scriptId: "rsi", inputs: { length: 14, bad: { x: 1 }, nan: null } }],
    };
    const r = parseIdeaFile(JSON.stringify(raw));
    expect(r.ok && r.idea.indicators).toEqual([{ scriptId: "rsi", inputs: { length: 14 }, visible: true }]);
    expect(r.ok && r.skipped).toBe(1);
  });

  it("keeps an indicator's pane and line looks, so a dragged or recoloured RSI comes back the same", () => {
    const rsi = { scriptId: "rsi", inputs: {}, visible: true, pane: "p1", styles: { plot0: { color: "amber" as const, width: 1 as const } } };
    const saved = toIdeaFile(newIdea("BTCUSDT", "4h", "line", [], 1, "abc", [rsi]));
    const r = parseIdeaFile(JSON.stringify(saved));
    expect(r.ok && r.idea.indicators).toEqual([rsi]);
    const bad = parseIdeaFile(JSON.stringify({ ...saved, indicators: [{ ...rsi, pane: "../x", styles: "red" }] }));
    expect(bad.ok && bad.idea.indicators).toEqual([{ scriptId: "rsi", inputs: {}, visible: true }]);
  });

  it("unknown timeframe and chart type fall back to 1h and candles; a missing title is made from the pair", () => {
    const raw = { ...toIdeaFile(idea("abc")), timeframe: "3d", chartType: "renko", title: "   " };
    const r = parseIdeaFile(JSON.stringify(raw));
    expect(r.ok && [r.idea.timeframe, r.idea.chartType, r.idea.title]).toEqual(["1h", "candles", "BTCUSDT"]);
  });

  it("a new idea owns a copy of the drawings, not the chart's objects", () => {
    const d = line("a");
    const i = newIdea("BTCUSDT", "1d", "candles", [d], 5, "x");
    d.points[0].price = 1;
    expect(i.drawings[0].points[0].price).toBe(100);
    expect(i).toMatchObject({ title: "BTCUSDT", note: "", indicators: [], createdAt: 5, updatedAt: 5 });
  });
});

describe("ideas: edit, rename, duplicate", () => {
  it("rename trims spaces, sets updatedAt, and a blank title keeps the old one", () => {
    const r = renameIdea(idea("abc"), "  BTC   breakout  ", 2000);
    expect([r.title, r.updatedAt]).toEqual(["BTC breakout", 2000]);
    expect(renameIdea(r, "   ", 3000).title).toBe("BTC breakout");
  });

  it("a very long title is cut to 80 characters", () => {
    expect(renameIdea(idea("abc"), "x".repeat(200), 2).title).toHaveLength(80);
  });

  it("duplicate gives a new id, a '(copy)' title, new times and its own drawings", () => {
    const a = { ...idea("abc", 1000, "BTC breakout"), note: "n" };
    const b = duplicateIdea(a, 5000, "def");
    expect(b).toMatchObject({ id: "def", title: "BTC breakout (copy)", note: "n", createdAt: 5000, updatedAt: 5000 });
    b.drawings[0].points[0].price = 1;
    expect(a.drawings[0].points[0].price).toBe(100);
  });

  it("every edit moves updatedAt", () => {
    const e = editIdea(idea("abc", 1000), { note: "plan", timeframe: "1d" }, 9000);
    expect([e.note, e.timeframe, e.updatedAt, e.createdAt]).toEqual(["plan", "1d", 9000, 1000]);
  });

  it("an imported idea whose id is taken gets a new id; a free id is kept", () => {
    const ids = ["new1", "new2"];
    expect(ideaForImport(idea("abc"), ["abc", "new1"], () => ids.shift()!).id).toBe("new2");
    expect(ideaForImport(idea("xyz"), ["abc"], () => "never").id).toBe("xyz");
  });

  it("export file name comes from the title", () => {
    expect(ideaFileName(idea("abc", 1, "BTC: breakout / 4h!"))).toBe("btc-breakout-4h.idea.json");
    expect(ideaFileName(idea("abc", 1, "€€€"))).toBe("abc.idea.json");
  });
});

describe("ideas: store", () => {
  it("save, list, load, remove", async () => {
    const disk = memoryDisk();
    const store = createIdeaStore(disk);
    const a = idea("a", 1000, "Alpha");
    await store.save(a);
    expect(await store.list()).toEqual({
      ideas: [{ id: "a", title: "Alpha", symbol: "BTCUSDT", timeframe: "4h", updatedAt: 1000 }],
      broken: [],
    });
    expect(await store.load("a")).toEqual(a);
    await store.remove("a");
    expect(await store.list()).toEqual({ ideas: [], broken: [] });
    expect(disk.files.size).toBe(0);
  });

  it("one key per idea and nothing else", async () => {
    const disk = memoryDisk();
    const store = createIdeaStore(disk);
    await store.save(idea("a"));
    await store.save(idea("b"));
    expect([...disk.files.keys()].sort()).toEqual(["teaktree.idea.a", "teaktree.idea.b"]);
  });

  it("lists newest change first; equal times by title", async () => {
    const store = createIdeaStore(memoryDisk());
    await store.save(idea("old", 1000, "Old"));
    await store.save(idea("new", 3000, "New"));
    await store.save(idea("mid2", 2000, "Mid B"));
    await store.save(idea("mid1", 2000, "Mid A"));
    expect((await store.list()).ideas.map((i) => i.id)).toEqual(["new", "mid1", "mid2", "old"]);
  });

  it("saving again replaces the idea (rename shows in the list)", async () => {
    const store = createIdeaStore(memoryDisk());
    const a = idea("a", 1000, "Alpha");
    await store.save(a);
    await store.save(renameIdea(a, "Alpha v2", 2000));
    const { ideas } = await store.list();
    expect(ideas.map((i) => [i.title, i.updatedAt])).toEqual([["Alpha v2", 2000]]);
  });

  it("a broken idea file is skipped and reported, the rest still list, and the file is left alone", async () => {
    const disk = memoryDisk();
    const store = createIdeaStore(disk);
    await store.save(idea("good", 1000, "Good"));
    disk.files.set("teaktree.idea.bad", "{ not json");
    disk.files.set("teaktree.idea.future", JSON.stringify({ ...toIdeaFile(idea("future")), version: 99 }));
    const list = await store.list();
    expect(list.ideas.map((i) => i.id)).toEqual(["good"]);
    expect(list.broken).toEqual([
      { id: "bad", error: "Not a JSON file." },
      { id: "future", error: "This file was made by a newer version of teaktree terminal." },
    ]);
    expect(disk.files.get("teaktree.idea.bad")).toBe("{ not json");
  });

  it("loading a broken file is an error, not an empty idea, so it is never overwritten by accident", async () => {
    const disk = memoryDisk();
    disk.files.set("teaktree.idea.bad", "{ not json");
    await expect(createIdeaStore(disk).load("bad")).rejects.toThrow("could not be read");
  });

  it("loading an idea that does not exist gives null", async () => {
    expect(await createIdeaStore(memoryDisk()).load("missing")).toBeNull();
  });

  it("ignores other keys (drawings, settings)", async () => {
    const disk = memoryDisk();
    disk.files.set("teaktree.drawings.BTCUSDT", "{}");
    disk.files.set("teaktree.settings", "{}");
    expect(await createIdeaStore(disk).list()).toEqual({ ideas: [], broken: [] });
  });

  it("refuses an unsafe id instead of writing outside the ideas", async () => {
    const store = createIdeaStore(memoryDisk());
    await expect(store.save({ ...idea("a"), id: "../settings" })).rejects.toThrow("not a valid idea id");
    await expect(store.load("../x")).rejects.toThrow("not a valid idea id");
  });

  it("a key whose inside id differs is read under the key's id", async () => {
    const disk = memoryDisk();
    disk.files.set("teaktree.idea.k1", fileOf(idea("other")));
    expect((await createIdeaStore(disk).load("k1"))?.id).toBe("k1");
  });
});

describe("ideas: open tabs", () => {
  it("opening adds a tab on the right once and makes it active", () => {
    let s = openTab(NO_TABS, "a");
    s = openTab(s, "b");
    s = openTab(s, "a");
    expect(s).toEqual({ open: ["a", "b"], active: "a" });
  });

  it("closing the active tab moves left; closing the first goes to Chart; closing another keeps the active", () => {
    const s = { open: ["a", "b", "c"], active: "b" };
    expect(closeTab(s, "b")).toEqual({ open: ["a", "c"], active: "a" });
    expect(closeTab({ open: ["a", "b"], active: "a" }, "a")).toEqual({ open: ["b"], active: null });
    expect(closeTab(s, "c")).toEqual({ open: ["a", "b"], active: "b" });
    expect(closeTab(s, "zzz")).toBe(s);
  });

  it("saved tabs from settings: bad ids and repeats dropped, stale active falls back to Chart", () => {
    expect(parseIdeaTabs(["a", "a", "../x", 5, "b"], "b")).toEqual({ open: ["a", "b"], active: "b" });
    expect(parseIdeaTabs(["a"], "gone")).toEqual({ open: ["a"], active: null });
    expect(parseIdeaTabs("nope", null)).toEqual({ open: [], active: null });
  });
});

describe("ideas: old notes become text boxes", () => {
  const LAST = { time: T + 3600, close: 123.45 };
  /** A version-1 file with a note, as the app wrote it before notes moved onto the chart. */
  const v1File = (note: string) => JSON.stringify({ ...toIdeaFile(idea("old")), version: 1, note });
  const parsed = (json: string) => {
    const r = parseIdeaFile(json);
    if (!r.ok) throw new Error(r.error);
    return r.idea;
  };

  it("a version-1 file still opens and its note is still readable", () => {
    expect(parsed(v1File("Thesis: breakout.")).note).toBe("Thesis: breakout.");
  });

  it("a note becomes one box at the last candle, at its close; the note is emptied", () => {
    const r = migrateIdeaNote(parsed(v1File("Thesis: breakout.")), LAST, "note1");
    const box: Drawing = {
      id: "note1",
      kind: "text",
      points: [{ time: LAST.time, price: LAST.close }],
      style: DEFAULT_STYLE,
      text: { ...DEFAULT_TEXT_LOOK, body: "Thesis: breakout." },
    };
    expect(r?.added).toEqual([box]);
    expect(r?.idea.note).toBe("");
    expect(r?.idea.drawings).toEqual([line("a"), box]);
    expect(r?.idea.updatedAt).toBe(1000); // the list does not reorder for it
  });

  it("an empty note makes nothing; a note of only spaces is just cleared", () => {
    expect(migrateIdeaNote(idea("abc"), LAST, "n")).toBeNull();
    const r = migrateIdeaNote({ ...idea("abc"), note: "  \n\t " }, LAST, "n");
    expect(r?.added).toEqual([]);
    expect(r?.idea).toEqual(idea("abc"));
  });

  it("waits while there are no candles", () => {
    expect(migrateIdeaNote({ ...idea("abc"), note: "plan" }, null, "n")).toBeNull();
  });

  it("runs once: the migrated idea, saved and opened again, makes nothing more", () => {
    const r = migrateIdeaNote(parsed(v1File("plan")), LAST, "n1")!;
    const reopened = parsed(fileOf(r.idea));
    expect(reopened.version).toBe(IDEA_VERSION);
    expect(migrateIdeaNote(reopened, LAST, "n2")).toBeNull();
    expect(reopened.drawings.filter((d) => d.kind === "text")).toHaveLength(1);
  });

  it("the note survives the round trip through the idea file and a drawings file, word for word", () => {
    const note = "Line 1\r\nLine 2\n\n   indented ✓ \"quoted\" <b>not html</b>\n" + "long ".repeat(4000);
    const r = migrateIdeaNote(parsed(v1File(note)), LAST, "n1")!;
    const reopened = parsed(fileOf(r.idea));
    const box = reopened.drawings.find((d) => d.kind === "text");
    expect(box?.text?.body).toBe(note);
    expect(box?.text?.body.length).toBe(note.length);
    const asDrawings = parseDrawingsFile(JSON.stringify(toDrawingsFile("BTCUSDT", reopened.drawings)));
    expect(asDrawings.ok && asDrawings.file.drawings.find((d) => d.kind === "text")?.text?.body).toBe(note);
  });

  it("a duplicated idea gets its own copy of the box", () => {
    const r = migrateIdeaNote(parsed(v1File("plan")), LAST, "n1")!;
    const copy = duplicateIdea(r.idea, 5000, "copy");
    copy.drawings[1].text!.body = "changed";
    expect(r.idea.drawings[1].text?.body).toBe("plan");
  });
});
