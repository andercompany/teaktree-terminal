import { describe, expect, it } from "vitest";
import { initialToolState, toolReducer, type ToolEvent, type ToolState } from "./tools";
import { DEFAULT_STYLE, DEFAULT_TEXT_LOOK, parseDrawingsFile, toDrawingsFile, type Drawing } from "./model";

const p = (time: number, price: number) => ({ time, price });

/** Feeds events in order, with predictable ids d1, d2, ... */
function run(events: ToolEvent[], start: ToolState = { ...initialToolState, symbol: "BTCUSDT" }) {
  let n = 0;
  return events.reduce((s, e) => toolReducer(s, e, () => `d${++n}`), start);
}

describe("drawing tools", () => {
  it("T, click, click draws a trendline and returns to select", () => {
    const s = run([
      { type: "key", key: "t" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "move", point: p(150, 12) },
      { type: "down", point: p(200, 15), hit: null },
    ]);
    expect(s.drawings).toEqual([{ id: "d1", kind: "trendline", points: [p(100, 10), p(200, 15)], style: DEFAULT_STYLE }]);
    expect(s.tool).toBe("select");
    expect(s.selectedId).toBe("d1");
    expect(s.draft).toBeNull();
  });

  it("shows a draft that follows the pointer before the second click", () => {
    const s = run([
      { type: "key", key: "r" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "move", point: p(180, 5) },
    ]);
    expect(s.drawings).toEqual([]);
    expect(s.draft?.points).toEqual([p(100, 10), p(180, 5)]);
  });

  it("ignores a second click on the same spot", () => {
    const s = run([
      { type: "key", key: "t" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "down", point: p(100, 10), hit: null },
    ]);
    expect(s.drawings).toEqual([]);
    expect(s.draft).not.toBeNull();
  });

  it("H and one click draws a horizontal line", () => {
    const s = run([
      { type: "key", key: "H" },
      { type: "down", point: p(100, 42), hit: null },
    ]);
    expect(s.drawings).toEqual([{ id: "d1", kind: "horizontal", points: [p(100, 42)], style: DEFAULT_STYLE }]);
  });

  it("Esc cancels a shape being placed", () => {
    const s = run([
      { type: "key", key: "t" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "key", key: "Escape" },
    ]);
    expect(s.drawings).toEqual([]);
    expect(s.draft).toBeNull();
    expect(s.tool).toBe("select");
  });

  it("dragging a handle moves only that end", () => {
    const drawn = run([
      { type: "key", key: "t" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "down", point: p(200, 20), hit: null },
    ]);
    const s = run(
      [
        { type: "down", point: p(200, 20), hit: { id: "d1", handle: 1 } },
        { type: "move", point: p(300, 30) },
        { type: "up" },
      ],
      drawn,
    );
    expect(s.drawings[0].points).toEqual([p(100, 10), p(300, 30)]);
    expect(s.drag).toBeNull();
  });

  it("dragging the body moves the whole drawing", () => {
    const drawn = run([
      { type: "key", key: "r" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "down", point: p(200, 20), hit: null },
    ]);
    const s = run(
      [
        { type: "down", point: p(150, 15), hit: { id: "d1", handle: null } },
        { type: "move", point: p(160, 18) },
      ],
      drawn,
    );
    expect(s.drawings[0].points).toEqual([p(110, 13), p(210, 23)]);
  });

  it("Delete removes the selected drawing; clicking empty space deselects", () => {
    const drawn = run([
      { type: "key", key: "h" },
      { type: "down", point: p(1, 1), hit: null },
      { type: "key", key: "h" },
      { type: "down", point: p(2, 2), hit: null },
    ]);
    const deleted = run([{ type: "key", key: "Delete" }], drawn);
    expect(deleted.drawings.map((d) => d.id)).toEqual(["d1"]);

    const deselected = run([{ type: "down", point: p(5, 5), hit: null }], drawn);
    expect(deselected.selectedId).toBeNull();
    expect(run([{ type: "key", key: "Delete" }], deselected).drawings).toHaveLength(2);
  });

  it("V switches back to select", () => {
    const s = run([
      { type: "key", key: "r" },
      { type: "key", key: "v" },
    ]);
    expect(s.tool).toBe("select");
  });

  it("R, click, click, P, 4, W, D, O: a red, thicker, dashed rectangle, then done", () => {
    const s = run([
      { type: "key", key: "r" },
      { type: "down", point: p(100, 10), hit: null },
      { type: "down", point: p(200, 20), hit: null },
      { type: "key", key: "p" },
      { type: "key", key: "4" },
      { type: "key", key: "w" },
      { type: "key", key: "d" },
    ]);
    expect(s.editing).toBe(true);
    expect(s.drawings[0].style).toEqual({ color: "red", width: 3, dashed: true });
    const done = run([{ type: "key", key: "o" }], s);
    expect(done.editing).toBe(false);
    expect(done.selectedId).toBeNull();
    expect(done.drawings[0].style.color).toBe("red");
  });

  it("Esc, Enter or a click also completes the properties step", () => {
    const open = run([
      { type: "key", key: "h" },
      { type: "down", point: p(1, 1), hit: null },
      { type: "key", key: "p" },
    ]);
    expect(run([{ type: "key", key: "Escape" }], open).editing).toBe(false);
    expect(run([{ type: "key", key: "Enter" }], open).editing).toBe(false);
    expect(run([{ type: "down", point: p(9, 9), hit: null }], open).editing).toBe(false);
  });

  it("the next drawing reuses the last style", () => {
    const s = run([
      { type: "key", key: "h" },
      { type: "down", point: p(1, 1), hit: null },
      { type: "key", key: "p" },
      { type: "key", key: "2" },
      { type: "key", key: "o" },
      { type: "key", key: "t" },
      { type: "down", point: p(1, 1), hit: null },
      { type: "down", point: p(2, 2), hit: null },
    ]);
    expect(s.drawings[1].style.color).toBe("blue");
  });

  it("P does nothing when nothing is selected; a tool key closes properties and starts that tool", () => {
    expect(run([{ type: "key", key: "p" }]).editing).toBe(false);
    const s = run([
      { type: "key", key: "h" },
      { type: "down", point: p(1, 1), hit: null },
      { type: "key", key: "p" },
      { type: "key", key: "r" },
    ]);
    expect(s.editing).toBe(false);
    expect(s.tool).toBe("rectangle");
  });

  it("loading another symbol replaces drawings and resets the tool", () => {
    const s = run([
      { type: "key", key: "t" },
      { type: "load", symbol: "ETHUSDT", drawings: [] },
    ]);
    expect(s).toEqual({ ...initialToolState, symbol: "ETHUSDT" });
  });
});

describe("position tools", () => {
  const H = 3600;
  const place = (key: string, extra: ToolEvent[] = []) =>
    run([{ type: "key", key }, { type: "down", point: p(10 * H, 100), hit: null, barSeconds: H }, ...extra]);

  it("L and one click places a long: stop 2% below, target 2:1 above, 30 bars wide", () => {
    const s = place("l");
    expect(s.drawings).toEqual([
      { id: "d1", kind: "long", points: [p(10 * H, 100), p(40 * H, 98), p(40 * H, 104)], style: DEFAULT_STYLE },
    ]);
    expect(s.tool).toBe("select");
    expect(s.selectedId).toBe("d1");
  });

  it("S places a short: stop above, target below", () => {
    expect(place("s").drawings[0]).toMatchObject({ kind: "short", points: [p(10 * H, 100), p(40 * H, 102), p(40 * H, 96)] });
  });

  it("dragging the stop moves its price and the shared end time", () => {
    const s = place("l", [
      { type: "down", point: p(40 * H, 98), hit: { id: "d1", handle: 1 } },
      { type: "move", point: p(50 * H, 95) },
      { type: "up" },
    ]);
    expect(s.drawings[0].points).toEqual([p(10 * H, 100), p(50 * H, 95), p(50 * H, 104)]);
  });

  it("refuses a stop dragged to the wrong side of the entry, but keeps the time part", () => {
    const s = place("l", [
      { type: "down", point: p(40 * H, 98), hit: { id: "d1", handle: 1 } },
      { type: "move", point: p(45 * H, 101) },
    ]);
    expect(s.drawings[0].points).toEqual([p(10 * H, 100), p(45 * H, 98), p(45 * H, 104)]);
  });

  it("refuses an entry dragged past the target, and never past the end time", () => {
    const s = place("l", [
      { type: "down", point: p(10 * H, 100), hit: { id: "d1", handle: 0 } },
      { type: "move", point: p(60 * H, 105) },
    ]);
    expect(s.drawings[0].points).toEqual([p(40 * H, 100), p(40 * H, 98), p(40 * H, 104)]);
  });

  it("the end can't be dragged before the start", () => {
    const s = place("l", [
      { type: "down", point: p(40 * H, 104), hit: { id: "d1", handle: 2 } },
      { type: "move", point: p(2 * H, 110) },
    ]);
    expect(s.drawings[0].points).toEqual([p(10 * H, 100), p(10 * H, 98), p(10 * H, 110)]);
  });

  it("dragging the body moves the whole tool", () => {
    const s = place("l", [
      { type: "down", point: p(20 * H, 101), hit: { id: "d1", handle: null } },
      { type: "move", point: p(22 * H, 111) },
    ]);
    expect(s.drawings[0].points).toEqual([p(12 * H, 110), p(42 * H, 108), p(42 * H, 114)]);
  });

  it("F flips long ↔ short, keeping the distances", () => {
    const s = place("l", [{ type: "key", key: "f" }]);
    expect(s.drawings[0]).toMatchObject({ kind: "short", points: [p(10 * H, 100), p(40 * H, 102), p(40 * H, 96)] });
    expect(run([{ type: "key", key: "f" }], s).drawings[0]).toMatchObject({ kind: "long" });
  });

  it("F does nothing to other drawings", () => {
    const s = run([
      { type: "key", key: "h" },
      { type: "down", point: p(1, 5), hit: null },
      { type: "key", key: "f" },
    ]);
    expect(s.drawings[0].kind).toBe("horizontal");
  });
});

describe("drawings file", () => {
  const drawing = { id: "a", kind: "trendline" as const, points: [p(1, 2), p(3, 4)], style: DEFAULT_STYLE };

  it("round-trips through JSON", () => {
    const json = JSON.stringify(toDrawingsFile("BTCUSDT", [drawing]));
    expect(parseDrawingsFile(json)).toEqual({ ok: true, file: toDrawingsFile("BTCUSDT", [drawing]), skipped: 0 });
  });

  it("skips broken drawings but keeps the rest", () => {
    const json = JSON.stringify({
      ...toDrawingsFile("BTCUSDT", [drawing]),
      drawings: [drawing, { id: "b", kind: "trendline", points: [p(1, 2)] }, { id: "c", kind: "circle", points: [] }],
    });
    const r = parseDrawingsFile(json);
    expect(r.ok && r.file.drawings).toEqual([drawing]);
    expect(r.ok && r.skipped).toBe(2);
  });

  it("opens files saved before drawings had a style", () => {
    const { style: _style, ...old } = drawing;
    const r = parseDrawingsFile(JSON.stringify({ ...toDrawingsFile("BTCUSDT", []), drawings: [old] }));
    expect(r.ok && r.file.drawings[0].style).toEqual(DEFAULT_STYLE);
  });

  it("round-trips a long and a short", () => {
    const long = { id: "l", kind: "long" as const, points: [p(1, 100), p(9, 95), p(9, 110)], style: DEFAULT_STYLE };
    const short = { id: "s", kind: "short" as const, points: [p(1, 100), p(9, 105), p(9, 90)], style: DEFAULT_STYLE };
    const json = JSON.stringify(toDrawingsFile("BTCUSDT", [long, short]));
    expect(parseDrawingsFile(json)).toEqual({ ok: true, file: toDrawingsFile("BTCUSDT", [long, short]), skipped: 0 });
  });

  it("writes version 3 and round-trips a note box, words, size and arrow kept exactly", () => {
    const body = "Line one\n\n  indented line, émoji ✓ and \"quotes\"\n" + "x".repeat(5000);
    const note: Drawing = {
      id: "n",
      kind: "text",
      points: [p(5, 101.5)],
      style: { ...DEFAULT_STYLE, color: "amber" },
      text: { body, size: "large", pointer: true },
    };
    const json = JSON.stringify(toDrawingsFile("BTCUSDT", [drawing, note]));
    expect(JSON.parse(json).version).toBe(3);
    const r = parseDrawingsFile(json);
    expect(r).toEqual({ ok: true, file: toDrawingsFile("BTCUSDT", [drawing, note]), skipped: 0 });
    expect(r.ok && r.file.drawings[1].text?.body).toBe(body);
  });

  it("still opens version-2 files with positions", () => {
    const long = { id: "l", kind: "long" as const, points: [p(1, 100), p(9, 95), p(9, 110)], style: DEFAULT_STYLE };
    const r = parseDrawingsFile(JSON.stringify({ ...toDrawingsFile("BTCUSDT", [drawing, long]), version: 2 }));
    expect(r.ok && r.file.drawings).toEqual([drawing, long]);
  });

  it("a note with no words skips; a bad size or arrow falls back to the default", () => {
    const raw = [
      { id: "a", kind: "text", points: [p(1, 2)], style: DEFAULT_STYLE },
      { id: "b", kind: "text", points: [p(1, 2)], style: DEFAULT_STYLE, text: { body: 42 } },
      { id: "c", kind: "text", points: [p(1, 2), p(3, 4)], style: DEFAULT_STYLE, text: { body: "two points" } },
      { id: "d", kind: "text", points: [p(1, 2)], style: DEFAULT_STYLE, text: { body: "ok", size: "huge", pointer: "yes" } },
    ];
    const r = parseDrawingsFile(JSON.stringify({ ...toDrawingsFile("BTCUSDT", []), drawings: raw }));
    expect(r.ok && r.file.drawings).toEqual([
      { id: "d", kind: "text", points: [p(1, 2)], style: DEFAULT_STYLE, text: { body: "ok", ...DEFAULT_TEXT_LOOK } },
    ]);
    expect(r.ok && r.skipped).toBe(3);
  });

  it("still opens version-1 files", () => {
    const r = parseDrawingsFile(JSON.stringify({ ...toDrawingsFile("BTCUSDT", [drawing]), version: 1 }));
    expect(r.ok && r.file.drawings).toEqual([drawing]);
  });

  it("skips a position with its stop on the wrong side or mismatched end times, keeps the rest", () => {
    const bad = [
      { id: "x", kind: "long", points: [p(1, 100), p(9, 105), p(9, 110)], style: DEFAULT_STYLE },
      { id: "y", kind: "short", points: [p(1, 100), p(9, 105), p(8, 90)], style: DEFAULT_STYLE },
    ];
    const r = parseDrawingsFile(JSON.stringify({ ...toDrawingsFile("BTCUSDT", [drawing]), drawings: [drawing, ...bad] }));
    expect(r.ok && r.file.drawings).toEqual([drawing]);
    expect(r.ok && r.skipped).toBe(2);
  });

  it("refuses files from a newer version and files that are not drawings", () => {
    expect(parseDrawingsFile(JSON.stringify({ ...toDrawingsFile("X", []), version: 99 })).ok).toBe(false);
    expect(parseDrawingsFile('{"hello":1}').ok).toBe(false);
    expect(parseDrawingsFile("not json").ok).toBe(false);
  });
});

describe("text tool (note boxes)", () => {
  const typed = (body: string): ToolEvent[] => [
    { type: "key", key: "n" },
    { type: "down", point: p(100, 50), hit: null },
    { type: "typeText", body },
  ];

  it("N, click places a note pinned to that candle and price, open for typing", () => {
    const s = run([
      { type: "key", key: "N" },
      { type: "down", point: p(100, 50), hit: null },
    ]);
    expect(s.drawings).toEqual([
      { id: "d1", kind: "text", points: [p(100, 50)], style: DEFAULT_STYLE, text: { body: "", ...DEFAULT_TEXT_LOOK } },
    ]);
    expect([s.tool, s.selectedId, s.textEditId]).toEqual(["select", "d1", "d1"]);
  });

  it("typing fills the note, line breaks kept; finishing keeps it selected", () => {
    const s = run([...typed("Breakout\nstop under 95"), { type: "textDone" }]);
    expect(s.drawings[0].text?.body).toBe("Breakout\nstop under 95");
    expect([s.textEditId, s.selectedId]).toEqual([null, "d1"]);
  });

  it("a note left empty or only spaces is removed when finished", () => {
    expect(run([...typed(""), { type: "textDone" }]).drawings).toEqual([]);
    const s = run([...typed("  \n "), { type: "key", key: "Escape" }]);
    expect([s.drawings, s.selectedId, s.textEditId]).toEqual([[], null, null]);
  });

  it("a click elsewhere finishes the note and then does what the click does", () => {
    const s = run([...typed("keep me"), { type: "down", point: p(300, 10), hit: null }]);
    expect(s.drawings.map((d) => d.text?.body)).toEqual(["keep me"]);
    expect([s.textEditId, s.selectedId]).toEqual([null, null]);
    // A click elsewhere while the note is still empty removes it.
    expect(run([...typed(""), { type: "down", point: p(300, 10), hit: null }]).drawings).toEqual([]);
  });

  it("picking another tool finishes the note", () => {
    const s = run([...typed("hi"), { type: "tool", tool: "trendline" }]);
    expect([s.textEditId, s.tool, s.drawings.length]).toEqual([null, "trendline", 1]);
  });

  it("while typing, keys other than Esc do nothing (the text box has them)", () => {
    const s = run([...typed("x"), { type: "key", key: "Delete" }, { type: "key", key: "t" }, { type: "key", key: "p" }]);
    expect([s.drawings.length, s.tool, s.editing, s.textEditId]).toEqual([1, "select", false, "d1"]);
  });

  it("Enter on a selected note, or editText (double-click), opens it again", () => {
    const done = run([...typed("first"), { type: "textDone" }]);
    expect(run([{ type: "key", key: "Enter" }], done).textEditId).toBe("d1");
    const other = run([{ type: "down", point: p(0, 0), hit: null }, { type: "editText", id: "d1" }], done);
    expect([other.textEditId, other.selectedId]).toEqual(["d1", "d1"]);
    const edited = run([{ type: "editText" }, { type: "typeText", body: "second" }, { type: "textDone" }], done);
    expect(edited.drawings[0].text?.body).toBe("second");
  });

  it("Enter and editText do nothing for other drawings", () => {
    const line = run([
      { type: "key", key: "h" },
      { type: "down", point: p(1, 5), hit: null },
    ]);
    expect(run([{ type: "key", key: "Enter" }], line).textEditId).toBeNull();
    expect(run([{ type: "editText", id: "d1" }], line).textEditId).toBeNull();
  });

  it("drags as a whole and deletes like any drawing", () => {
    const done = run([...typed("move me"), { type: "textDone" }]);
    const moved = run(
      [
        { type: "down", point: p(110, 52), hit: { id: "d1", handle: null } },
        { type: "move", point: p(130, 60) },
        { type: "up" },
      ],
      done,
    );
    expect(moved.drawings[0].points).toEqual([p(120, 58)]);
    expect(run([{ type: "key", key: "Delete" }], moved).drawings).toEqual([]);
  });

  it("properties: 1–6 colour, W cycles size, A toggles the arrow, D does nothing, E edits the text", () => {
    const done = run([...typed("n"), { type: "textDone" }, { type: "key", key: "p" }]);
    expect(done.editing).toBe(true);
    const s = run(
      [
        { type: "key", key: "5" },
        { type: "key", key: "w" },
        { type: "key", key: "a" },
        { type: "key", key: "d" },
      ],
      done,
    );
    expect(s.drawings[0].style).toEqual({ ...DEFAULT_STYLE, color: "amber" });
    expect(s.drawings[0].text).toEqual({ body: "n", size: "large", pointer: true });
    expect(s.editing).toBe(true);
    const e = run([{ type: "key", key: "e" }], s);
    expect([e.editing, e.textEditId]).toEqual([false, "d1"]);
    // The next note starts with the last size and arrow.
    const next = run([{ type: "textDone" }, { type: "key", key: "n" }, { type: "down", point: p(5, 5), hit: null }], e);
    expect(next.drawings[1].text).toEqual({ body: "", size: "large", pointer: true });
  });

  it("deleting the note being typed closes the text box", () => {
    const s = run([...typed("x"), { type: "deleteSelected" }]);
    expect([s.drawings, s.textEditId]).toEqual([[], null]);
  });

  it("add appends drawings made outside the tools, once", () => {
    const note: Drawing = { id: "m", kind: "text", points: [p(1, 2)], style: DEFAULT_STYLE, text: { body: "old note", ...DEFAULT_TEXT_LOOK } };
    const s = run([{ type: "add", drawings: [note] }, { type: "add", drawings: [note] }]);
    expect(s.drawings).toEqual([note]);
  });

  it("a load (switching pair or idea) closes the text box", () => {
    const s = run([...typed("x"), { type: "load", symbol: "ETHUSDT", drawings: [] }]);
    expect(s.textEditId).toBeNull();
  });
});
