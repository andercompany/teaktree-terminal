// Seam 1 contract tests: drive the engine's commands against a fake Binance
// and an in-memory disk. The Rust engine must pass the same cases.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBinance, TRADE_BATCH_MS, type BinanceDeps } from "../data/binance";
import type { Candle, FeedStatus, Trade } from "../data/source";
import { mergeTrades } from "../data/trades";
import { DEFAULT_STYLE, type Drawing } from "../drawings/model";
import type { IdeaStorage } from "../ideas/store";
import { newIdea, toIdeaFile, type TradeIdea } from "../ideas/model";
import type { ScriptFile } from "../indicators/contract";
import type { Engine } from "./engine";
import { createWebEngine } from "./web";
import { defaultLayout } from "../layout/model";

const HOUR = 3600;
const NOW = 1_765_000_000 - (1_765_000_000 % HOUR); // a fixed "now", on an hour boundary
const LAST_TRADE = 1000; // the newest trade id recentTrades knows

/** A fake Binance: 5000 hourly candles ending at NOW, answering like the real klines endpoint. */
function fakeBinance() {
  const calls: string[] = [];
  const sockets: FakeSocket[] = [];
  let failPairs = 0;

  class FakeSocket {
    onopen: (() => void) | null = null;
    onmessage: ((msg: { data: unknown }) => void) | null = null;
    onclose: (() => void) | null = null;
    closed = false;
    constructor(public url: string) {
      sockets.push(this);
    }
    close() {
      this.closed = true;
    }
  }

  // All 12 fields, as Binance sends them; index 9 is the taker buy base volume.
  const kline = (t: number) => [t * 1000, "100", "110", "90", String(100 + (t % 7)), "5", t * 1000 + 3599999, "500", 42, "3.25", "325", "0"];
  // Trade ids run up to LAST_TRADE; even ids were sold by the taker (m: buyer was the maker).
  const aggTrade = (id: number) => ({ a: id, p: String(100 + (id % 5)), q: "0.25", f: 2 * id, l: 2 * id + 1, T: NOW * 1000 + id, m: id % 2 === 0, M: true });

  const fetch: BinanceDeps["fetch"] = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.pathname.endsWith("/exchangeInfo")) {
      if (failPairs-- > 0) return { ok: false, status: 503, json: async () => ({}) };
      return {
        ok: true,
        status: 200,
        json: async () => ({
          symbols: [
            { symbol: "BTCUSDT", baseAsset: "BTC", quoteAsset: "USDT", filters: [{ filterType: "PRICE_FILTER", tickSize: "0.01" }, { filterType: "LOT_SIZE", stepSize: "0.00001000" }] },
            { symbol: "ZZZUSDT", baseAsset: "ZZZ", quoteAsset: "USDT", filters: [] },
          ],
        }),
      };
    }
    if (u.pathname.endsWith("/klines")) {
      if (u.searchParams.get("symbol") === "NOPE") return { ok: false, status: 400, json: async () => ({}) };
      const step = u.searchParams.get("interval") === "1h" ? HOUR : 86400;
      const limit = Number(u.searchParams.get("limit"));
      const end = u.searchParams.has("endTime") ? Math.floor(Number(u.searchParams.get("endTime")) / 1000) : NOW;
      const last = end - (end % step);
      const first = Math.max(NOW - 5000 * HOUR, last - (limit - 1) * step);
      const rows: unknown[] = [];
      for (let t = first; t <= last; t += step) rows.push(kline(t));
      return { ok: true, status: 200, json: async () => rows };
    }
    if (u.pathname.endsWith("/aggTrades")) {
      if (u.searchParams.get("symbol") === "NOPE") return { ok: false, status: 400, json: async () => ({}) };
      const limit = Number(u.searchParams.get("limit") ?? 500);
      // Trade id i happened at NOW * 1000 + i ms. With fromId or startTime: the trades from there on.
      let from = LAST_TRADE - limit + 1;
      if (u.searchParams.has("fromId")) from = Number(u.searchParams.get("fromId"));
      if (u.searchParams.has("startTime")) from = Number(u.searchParams.get("startTime")) - NOW * 1000;
      const end = u.searchParams.has("endTime") ? Number(u.searchParams.get("endTime")) - NOW * 1000 : LAST_TRADE;
      const rows: unknown[] = [];
      for (let id = Math.max(1, from); id <= Math.min(LAST_TRADE, end) && rows.length < limit; id++) rows.push(aggTrade(id));
      return { ok: true, status: 200, json: async () => rows };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  return {
    deps: { fetch, WebSocket: FakeSocket } as BinanceDeps,
    calls,
    sockets,
    /** A live aggTrade message for trade `id`, as the stream sends it. */
    tradeMessage: (id: number) => ({ data: JSON.stringify({ e: "aggTrade", E: NOW * 1000 + id, s: "BTCUSDT", ...aggTrade(id) }) }),
    failPairsTimes: (n: number) => (failPairs = n),
  };
}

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

const line = (id: string): Drawing => ({
  id,
  kind: "trendline",
  points: [
    { time: NOW - 10 * HOUR, price: 100 },
    { time: NOW, price: 120 },
  ],
  style: DEFAULT_STYLE,
});

let fake: ReturnType<typeof fakeBinance>;
let disk: ReturnType<typeof memoryDisk>;
let engine: Engine;

beforeEach(() => {
  fake = fakeBinance();
  disk = memoryDisk();
  engine = createWebEngine(createBinance(fake.deps), disk);
});

describe("engine: pairs", () => {
  it("lists pairs with full names and tick size, unknown names empty", async () => {
    const pairs = await engine.listPairs();
    expect(pairs[0]).toEqual({ symbol: "BTCUSDT", base: "BTC", quote: "USDT", name: "Bitcoin", tickSize: 0.01, stepSize: 0.00001 });
    expect(pairs[1]).toMatchObject({ symbol: "ZZZUSDT", name: "", tickSize: 0.01, stepSize: 0 });
  });

  it("downloads the list once", async () => {
    await engine.listPairs();
    await engine.listPairs();
    expect(fake.calls.filter((c) => c.includes("exchangeInfo"))).toHaveLength(1);
  });

  it("retries after a failed download instead of remembering the failure", async () => {
    fake.failPairsTimes(1);
    await expect(engine.listPairs()).rejects.toThrow("503");
    await expect(engine.listPairs()).resolves.toHaveLength(2);
  });
});

describe("engine: candles", () => {
  it("returns the newest candles, oldest first", async () => {
    const c = await engine.candles("BTCUSDT", "1h", { limit: 3 });
    expect(c.map((x) => x.time)).toEqual([NOW - 2 * HOUR, NOW - HOUR, NOW]);
    expect(c[0]).toMatchObject({ open: 100, high: 110, low: 90, volume: 5, buyVolume: 3.25 });
  });

  it("scroll-back: pages join with no gap and no repeated candle", async () => {
    const page1 = await engine.candles("BTCUSDT", "1h", { limit: 1000 });
    const page2 = await engine.candles("BTCUSDT", "1h", { limit: 1000, before: page1[0].time });
    expect(page2.at(-1)!.time).toBe(page1[0].time - HOUR);
    const all = [...page2, ...page1].map((x) => x.time);
    expect(new Set(all).size).toBe(2000);
  });

  it("scroll-back ends with an empty page when history runs out", async () => {
    let before: number | undefined;
    let pages = 0;
    for (;;) {
      const page = await engine.candles("BTCUSDT", "1h", { limit: 1000, before });
      if (page.length === 0) break;
      before = page[0].time;
      pages += 1;
      if (pages > 10) throw new Error("never ended");
    }
    expect(pages).toBe(6); // 5001 candles = 5 full pages + 1
  });

  it("asks Binance for the timeframe the user picked", async () => {
    await engine.candles("BTCUSDT", "1d", { limit: 2 });
    expect(fake.calls.at(-1)).toContain("interval=1d");
  });

  it("reports a Binance error instead of returning nothing", async () => {
    await expect(engine.candles("NOPE", "1h")).rejects.toThrow("Binance answered 400");
  });
});

describe("engine: live updates", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("streams the live candle and reports its status", () => {
    const got: Candle[] = [];
    const status: FeedStatus[] = [];
    engine.subscribe("BTCUSDT", "1h", (c) => got.push(c), (s) => status.push(s));
    const ws = fake.sockets[0];
    expect(ws.url).toMatch(/btcusdt@kline_1h$/);
    ws.onopen!();
    ws.onmessage!({ data: JSON.stringify({ k: { t: NOW * 1000, o: "1", h: "2", l: "0.5", c: "1.5", v: "9", V: "6.5" } }) });
    expect(got).toEqual([{ time: NOW, open: 1, high: 2, low: 0.5, close: 1.5, volume: 9, buyVolume: 6.5 }]);
    expect(status).toEqual(["connecting", "live"]);
  });

  it("reconnects after a drop, waiting longer each time up to 30 s", () => {
    const status: FeedStatus[] = [];
    engine.subscribe("BTCUSDT", "1h", () => {}, (s) => status.push(s));
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = fake.sockets.length;
      fake.sockets.at(-1)!.onclose!();
      let waited = 0;
      while (fake.sockets.length === before) {
        vi.advanceTimersByTime(1000);
        waited += 1000;
      }
      waits.push(waited / 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30]);
    expect(status.at(-1)).toBe("reconnecting");
    fake.sockets.at(-1)!.onopen!();
    expect(status.at(-1)).toBe("live");
  });

  it("stop closes the stream and never reconnects", () => {
    const stop = engine.subscribe("BTCUSDT", "1h", () => {}, () => {});
    stop();
    fake.sockets[0].onclose!();
    vi.advanceTimersByTime(60_000);
    expect(fake.sockets).toHaveLength(1);
    expect(fake.sockets[0].closed).toBe(true);
  });
});

describe("engine: recent trades", () => {
  it("lists the latest trades, oldest first, with the taker's side", async () => {
    const trades = await engine.recentTrades("BTCUSDT", 3);
    expect(fake.calls.at(-1)).toContain("/aggTrades?symbol=BTCUSDT&limit=3");
    expect(trades).toEqual([
      { id: 998, time: NOW * 1000 + 998, price: 103, qty: 0.25, side: "sell" },
      { id: 999, time: NOW * 1000 + 999, price: 104, qty: 0.25, side: "buy" },
      { id: 1000, time: NOW * 1000 + 1000, price: 100, qty: 0.25, side: "sell" },
    ]);
  });

  it("asks for 500 when no limit is given", async () => {
    expect(await engine.recentTrades("BTCUSDT")).toHaveLength(500);
    expect(fake.calls.at(-1)).toContain("limit=500");
  });

  it("reports a Binance error instead of returning nothing", async () => {
    await expect(engine.recentTrades("NOPE")).rejects.toThrow("Binance answered 400");
  });
});

describe("engine: trade history", () => {
  it("tradesFrom gives up to 1000 trades from an id, oldest first, with no gaps", async () => {
    const page = await engine.tradesFrom("BTCUSDT", 200, 1000);
    expect(page.length).toBe(801); // ids 200 … 1000, the newest
    expect(page[0]).toEqual({ id: 200, time: NOW * 1000 + 200, price: 100, qty: 0.25, side: "sell" });
    expect(page.every((t, i) => t.id === 200 + i)).toBe(true);
    expect(fake.calls.at(-1)).toContain("fromId=200");
    expect((await engine.tradesFrom("BTCUSDT", 1, 10)).map((t) => t.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it("firstTradeAt finds the first trade at or after a time, within the hour", async () => {
    expect((await engine.firstTradeAt("BTCUSDT", NOW * 1000 + 300))?.id).toBe(300);
    const url = new URL(fake.calls.at(-1)!);
    expect(Number(url.searchParams.get("endTime")) - Number(url.searchParams.get("startTime"))).toBe(3_599_999);
    expect(await engine.firstTradeAt("BTCUSDT", NOW * 1000 + 5000)).toBeNull();
  });

  it("an error answer is an error, not an empty list", async () => {
    await expect(engine.tradesFrom("NOPE", 1)).rejects.toThrow("400");
    await expect(engine.firstTradeAt("NOPE", NOW * 1000)).rejects.toThrow("400");
  });
});

describe("engine: live trades", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("streams trades in batches, oldest first, with the taker's side, and reports its status", () => {
    const batches: Trade[][] = [];
    const status: FeedStatus[] = [];
    engine.subscribeTrades("BTCUSDT", (t) => batches.push(t), (s) => status.push(s));
    const ws = fake.sockets[0];
    expect(ws.url).toMatch(/btcusdt@aggTrade$/);
    ws.onopen!();
    for (const id of [1001, 1002, 1003]) ws.onmessage!(fake.tradeMessage(id));
    vi.advanceTimersByTime(TRADE_BATCH_MS);
    expect(batches).toEqual([
      [
        { id: 1001, time: NOW * 1000 + 1001, price: 101, qty: 0.25, side: "buy" },
        { id: 1002, time: NOW * 1000 + 1002, price: 102, qty: 0.25, side: "sell" },
        { id: 1003, time: NOW * 1000 + 1003, price: 103, qty: 0.25, side: "buy" },
      ],
    ]);
    ws.onmessage!(fake.tradeMessage(1004));
    vi.advanceTimersByTime(TRADE_BATCH_MS);
    expect(batches.map((b) => b.map((t) => t.id))).toEqual([[1001, 1002, 1003], [1004]]);
    expect(status).toEqual(["connecting", "live"]);
  });

  it("reconnects after a drop with the same waits as candles", () => {
    const status: FeedStatus[] = [];
    engine.subscribeTrades("BTCUSDT", () => {}, (s) => status.push(s));
    const waits: number[] = [];
    for (let i = 0; i < 7; i++) {
      const before = fake.sockets.length;
      fake.sockets.at(-1)!.onclose!();
      let waited = 0;
      while (fake.sockets.length === before) {
        vi.advanceTimersByTime(1000);
        waited += 1000;
      }
      waits.push(waited / 1000);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 30, 30]);
    expect(fake.sockets.at(-1)!.url).toMatch(/btcusdt@aggTrade$/);
    fake.sockets.at(-1)!.onopen!();
    expect(status.at(-1)).toBe("live");
  });

  it("stop closes the stream, drops a half-filled batch and never reconnects", () => {
    const batches: Trade[][] = [];
    const stop = engine.subscribeTrades("BTCUSDT", (t) => batches.push(t), () => {});
    fake.sockets[0].onopen!();
    fake.sockets[0].onmessage!(fake.tradeMessage(1001));
    stop();
    fake.sockets[0].onclose!();
    vi.advanceTimersByTime(60_000);
    expect(batches).toEqual([]);
    expect(fake.sockets).toHaveLength(1);
    expect(fake.sockets[0].closed).toBe(true);
  });

  it("the list and the stream number trades alike, so merging by id shows each trade once", async () => {
    let streamed: Trade[] = [];
    engine.subscribeTrades("BTCUSDT", (t) => (streamed = mergeTrades(streamed, t, 500)), () => {});
    fake.sockets[0].onopen!();
    // The stream starts before the list arrives: trades 999 and 1000 come from both.
    for (const id of [999, 1000, 1001]) fake.sockets[0].onmessage!(fake.tradeMessage(id));
    vi.advanceTimersByTime(TRADE_BATCH_MS);
    const listed = await engine.recentTrades("BTCUSDT", 3);
    expect(listed.find((t) => t.id === 1000)).toEqual(streamed.find((t) => t.id === 1000));
    expect(mergeTrades(streamed, listed, 500).map((t) => t.id)).toEqual([998, 999, 1000, 1001]);
    expect(mergeTrades(listed, streamed, 500).map((t) => t.id)).toEqual([998, 999, 1000, 1001]);
    expect(mergeTrades(listed, streamed, 2).map((t) => t.id)).toEqual([1000, 1001]);
  });
});

describe("engine: drawings on disk", () => {
  it("saves and loads each pair's drawings separately", async () => {
    await engine.saveDrawings("BTCUSDT", [line("a")]);
    await engine.saveDrawings("ETHUSDT", [line("b"), line("c")]);
    expect(await engine.loadDrawings("BTCUSDT")).toEqual([line("a")]);
    expect((await engine.loadDrawings("ETHUSDT")).map((d) => d.id)).toEqual(["b", "c"]);
  });

  it("a pair with no file has no drawings", async () => {
    expect(await engine.loadDrawings("SOLUSDT")).toEqual([]);
  });

  it("saving an empty list removes the file", async () => {
    await engine.saveDrawings("BTCUSDT", [line("a")]);
    await engine.saveDrawings("BTCUSDT", []);
    expect(disk.files.size).toBe(0);
  });

  it("writes the shared file format, so files move between the browser and the desktop app", async () => {
    await engine.saveDrawings("BTCUSDT", [line("a")]);
    const file = JSON.parse([...disk.files.values()][0]);
    expect(file).toMatchObject({ format: "teaktree-drawings", version: 3, symbol: "BTCUSDT" });
  });

  it("an unreadable file is an error, not an empty list, so it is never overwritten by accident", async () => {
    disk.files.set("teaktree.drawings.BTCUSDT", "{ not json");
    await expect(engine.loadDrawings("BTCUSDT")).rejects.toThrow("could not be read");
    expect(disk.files.get("teaktree.drawings.BTCUSDT")).toBe("{ not json");
  });
});

describe("engine: settings", () => {
  const DEFAULTS = {
    chartType: "candles",
    look: { up: null, down: null, line: null, background: null, grid: true },
    accountSize: 10_000,
    riskPct: 1,
    ideaTabs: { open: [], active: null },
    chartIndicators: [],
    layout: null,
    volumeProfile: false,
    marketProfile: false,
    tape: { big: {}, bigOnly: false },
  };

  it("gives the defaults before anything is saved", async () => {
    expect(await engine.loadSettings()).toEqual(DEFAULTS);
  });

  it("save then load gives back the same settings, open tabs included", async () => {
    const s = {
      chartType: "area" as const,
      look: { up: "#00aa00", down: null, line: "#123456", background: null, grid: false },
      accountSize: 2500,
      riskPct: 0.5,
      ideaTabs: { open: ["a", "b"], active: "b" },
      chartIndicators: [],
      layout: { v: 1 as const, model: defaultLayout() },
      volumeProfile: true,
      marketProfile: false,
      tape: { big: { USDT: 25_000, BTC: 0.5 }, bigOnly: true },
    };
    await engine.saveSettings(s);
    expect(await engine.loadSettings()).toEqual(s);
  });

  it("the tape's big-trade values are kept per quote currency; a bad one is dropped alone", async () => {
    disk.files.set("teaktree.settings", JSON.stringify({ tape: { big: { USDT: 5000, BTC: -1, "../x": 3, ETH: "2", FDUSD: 0 }, bigOnly: "yes" } }));
    expect((await engine.loadSettings()).tape).toEqual({ big: { USDT: 5000, FDUSD: 0 }, bigOnly: false });
  });

  it("a broken or partly wrong file falls back to defaults field by field", async () => {
    disk.files.set("teaktree.settings", "{ not json");
    expect(await engine.loadSettings()).toEqual(DEFAULTS);
    disk.files.set("teaktree.settings", JSON.stringify({ chartType: "renko", accountSize: -5, riskPct: 2 }));
    expect(await engine.loadSettings()).toEqual({ ...DEFAULTS, riskPct: 2 });
    // Chart colours: each bad one falls back alone (to the theme's colour).
    disk.files.set("teaktree.settings", JSON.stringify({ look: { up: "#ABCDEF", down: "red", line: "#12345", background: 7, grid: "no" } }));
    expect((await engine.loadSettings()).look).toEqual({ up: "#abcdef", down: null, line: null, background: null, grid: true });
  });

  it("keeps each indicator's pane and line looks; bad looks are dropped field by field", async () => {
    const chartIndicators = [
      { scriptId: "a1", inputs: {}, visible: true, pane: "p1", styles: { plot0: { color: "red" as const, width: 3 as const, dashed: true } } },
    ];
    await engine.saveSettings({ ...(await engine.loadSettings()), chartIndicators });
    expect((await engine.loadSettings()).chartIndicators).toEqual(chartIndicators);
    disk.files.set(
      "teaktree.settings",
      JSON.stringify({ chartIndicators: [{ scriptId: "a1", styles: { plot0: { color: "pink", width: 9, dashed: false }, "../x": { color: "red" } } }] }),
    );
    expect((await engine.loadSettings()).chartIndicators[0].styles).toEqual({ plot0: { dashed: false } });
  });

  it("keeps the chart's indicators; a broken entry is dropped, not the list", async () => {
    const chartIndicators = [{ scriptId: "a1", inputs: { length: 20 }, visible: false }];
    await engine.saveSettings({ ...(await engine.loadSettings()), chartIndicators });
    expect((await engine.loadSettings()).chartIndicators).toEqual(chartIndicators);
    disk.files.set("teaktree.settings", JSON.stringify({ chartIndicators: [{ scriptId: "../x" }, { scriptId: "b2" }] }));
    expect((await engine.loadSettings()).chartIndicators).toEqual([{ scriptId: "b2", inputs: {}, visible: true }]);
  });

  it("profile switches: anything but true is off, each on its own", async () => {
    disk.files.set("teaktree.settings", JSON.stringify({ riskPct: 2, volumeProfile: "yes", marketProfile: true }));
    expect(await engine.loadSettings()).toEqual({ ...DEFAULTS, riskPct: 2, marketProfile: true });
  });

  it("saved tabs: bad ids and repeats dropped, a stale active tab falls back to Chart", async () => {
    disk.files.set("teaktree.settings", JSON.stringify({ ideaTabs: { open: ["a", "a", "../x", 7, "b"], active: "gone" } }));
    expect((await engine.loadSettings()).ideaTabs).toEqual({ open: ["a", "b"], active: null });
  });

  it("a broken or unknown panel layout falls back to the default (null), the rest is kept", async () => {
    disk.files.set("teaktree.settings", JSON.stringify({ riskPct: 2, layout: { v: 1, model: { layout: { type: "row", children: [] } } } }));
    expect(await engine.loadSettings()).toEqual({ ...DEFAULTS, riskPct: 2 });
    disk.files.set("teaktree.settings", JSON.stringify({ layout: { v: 99, model: defaultLayout() } }));
    expect((await engine.loadSettings()).layout).toBeNull();
  });
});

describe("engine: trade ideas", () => {
  const idea = (id: string, updatedAt: number, title = id): TradeIdea => ({
    ...newIdea("BTCUSDT", "4h", "line", [line("a")], updatedAt, id),
    title,
  });

  it("save, list, load and delete", async () => {
    const a = { ...idea("a", 1000, "BTC breakout"), note: "Wrong below 95." };
    await engine.saveIdea(a);
    expect(await engine.loadIdea("a")).toEqual(a);
    expect((await engine.listIdeas()).ideas.map((i) => i.id)).toEqual(["a"]);
    await engine.deleteIdea("a");
    expect(await engine.listIdeas()).toEqual({ ideas: [], broken: [] });
    expect(await engine.loadIdea("a")).toBeNull();
  });

  it("lists newest change first, with only what the list shows", async () => {
    await engine.saveIdea(idea("old", 1000, "Old"));
    await engine.saveIdea(idea("new", 2000, "New"));
    const { ideas } = await engine.listIdeas();
    expect(ideas).toEqual([
      { id: "new", title: "New", symbol: "BTCUSDT", timeframe: "4h", updatedAt: 2000 },
      { id: "old", title: "Old", symbol: "BTCUSDT", timeframe: "4h", updatedAt: 1000 },
    ]);
  });

  it("saving again replaces the idea", async () => {
    await engine.saveIdea(idea("a", 1000, "First"));
    await engine.saveIdea(idea("a", 2000, "Renamed"));
    expect((await engine.listIdeas()).ideas).toMatchObject([{ id: "a", title: "Renamed", updatedAt: 2000 }]);
  });

  it("writes one file per idea in the shared format, so ideas move between the browser and the desktop app", async () => {
    await engine.saveIdea(idea("a", 1000));
    await engine.saveIdea(idea("b", 1000));
    expect(disk.files.size).toBe(2);
    const file = JSON.parse(disk.files.get("teaktree.idea.a")!);
    expect(file).toMatchObject({ format: "teaktree-idea", version: 2, id: "a", symbol: "BTCUSDT", timeframe: "4h", chartType: "line" });
  });

  it("a broken idea file is skipped and reported, never fatal, and left untouched", async () => {
    await engine.saveIdea(idea("good", 1000));
    disk.files.set("teaktree.idea.bad", "{ not json");
    const list = await engine.listIdeas();
    expect(list.ideas.map((i) => i.id)).toEqual(["good"]);
    expect(list.broken).toEqual([{ id: "bad", error: "Not a JSON file." }]);
    expect(disk.files.get("teaktree.idea.bad")).toBe("{ not json");
  });

  it("a file from a newer version is refused with a clear message", async () => {
    disk.files.set("teaktree.idea.future", JSON.stringify({ ...toIdeaFile(idea("future", 1000)), version: 3 }));
    expect((await engine.listIdeas()).broken).toEqual([
      { id: "future", error: "This file was made by a newer version of teaktree terminal." },
    ]);
    await expect(engine.loadIdea("future")).rejects.toThrow("newer version");
  });

  it("an unreadable idea is an error, not an empty idea, so it is never overwritten by accident", async () => {
    disk.files.set("teaktree.idea.bad", "{ not json");
    await expect(engine.loadIdea("bad")).rejects.toThrow("could not be read");
  });

  it("an idea owns its drawings: saving the pair's drawings does not change it", async () => {
    await engine.saveIdea(idea("a", 1000));
    await engine.saveDrawings("BTCUSDT", [line("x"), line("y")]);
    expect((await engine.loadIdea("a"))!.drawings.map((d) => d.id)).toEqual(["a"]);
  });

  it("refuses an id that is not a safe file name", async () => {
    await expect(engine.saveIdea({ ...idea("a", 1000), id: "../settings" })).rejects.toThrow("not a valid idea id");
    await expect(engine.loadIdea("../settings")).rejects.toThrow("not a valid idea id");
    await expect(engine.deleteIdea("a/b")).rejects.toThrow("not a valid idea id");
  });
});

const scriptFile = (id: string, name = "My EMA", updatedAt = 1_000): ScriptFile => ({
  format: "teaktree-script",
  version: 1,
  id,
  name,
  source: 'indicator({ name: "EMA", overlay: true });\nplot(ta.ema(close, 14));',
  createdAt: 500,
  updatedAt,
});

describe("engine: scripts on disk", () => {
  it("lists nothing before anything is saved", async () => {
    expect(await engine.listScripts()).toEqual({ scripts: [], broken: [] });
  });

  it("save, list (summary only, newest first), load gives back the same script", async () => {
    await engine.saveScript(scriptFile("a1", "Older", 1_000));
    await engine.saveScript(scriptFile("b2", "Newer", 2_000));
    expect(await engine.listScripts()).toEqual({
      scripts: [
        { id: "b2", name: "Newer", updatedAt: 2_000 },
        { id: "a1", name: "Older", updatedAt: 1_000 },
      ],
      broken: [],
    });
    expect(await engine.loadScript("a1")).toEqual(scriptFile("a1", "Older", 1_000));
  });

  it("saving again replaces the script; it is listed once", async () => {
    await engine.saveScript(scriptFile("a1", "First", 1_000));
    await engine.saveScript(scriptFile("a1", "Renamed", 3_000));
    expect((await engine.listScripts()).scripts).toEqual([{ id: "a1", name: "Renamed", updatedAt: 3_000 }]);
  });

  it("a missing script loads as null", async () => {
    expect(await engine.loadScript("nope")).toBeNull();
  });

  it("delete removes the file; deleting twice is not an error", async () => {
    await engine.saveScript(scriptFile("a1"));
    await engine.deleteScript("a1");
    await engine.deleteScript("a1");
    expect(await engine.loadScript("a1")).toBeNull();
    expect(disk.files.size).toBe(0);
  });

  it("writes the shared file format, one file per script", async () => {
    await engine.saveScript(scriptFile("a1"));
    const file = JSON.parse(disk.files.get("teaktree.script.a1")!);
    expect(file).toMatchObject({ format: "teaktree-script", version: 1, id: "a1", name: "My EMA" });
  });

  it("a broken or newer file is skipped and reported, left untouched; the others still list", async () => {
    await engine.saveScript(scriptFile("a1", "Good"));
    disk.files.set("teaktree.script.b2", "{ not json");
    disk.files.set("teaktree.script.c3", JSON.stringify({ ...scriptFile("c3"), version: 2 }));
    const list = await engine.listScripts();
    expect(list.scripts.map((s) => s.id)).toEqual(["a1"]);
    expect(list.broken).toEqual([
      { id: "b2", error: "Not a JSON file." },
      { id: "c3", error: "This file was made by a newer version of teaktree terminal." },
    ]);
    expect(disk.files.get("teaktree.script.b2")).toBe("{ not json");
  });

  it("an unreadable or newer file is an error on load, not null, so it is never overwritten by accident", async () => {
    disk.files.set("teaktree.script.b2", "{ not json");
    disk.files.set("teaktree.script.c3", JSON.stringify({ ...scriptFile("c3"), version: 2 }));
    await expect(engine.loadScript("b2")).rejects.toThrow("could not be read");
    await expect(engine.loadScript("c3")).rejects.toThrow("newer version");
  });

  it("refuses ids that could escape the scripts folder, on every command", async () => {
    await expect(engine.saveScript(scriptFile("../settings"))).rejects.toThrow();
    await expect(engine.loadScript("../settings")).rejects.toThrow();
    await expect(engine.deleteScript("a/b")).rejects.toThrow();
    expect(disk.files.size).toBe(0);
  });

  it("scripts, ideas, drawings and settings never show up in each other's lists", async () => {
    await engine.saveScript(scriptFile("a1"));
    await engine.saveDrawings("BTCUSDT", [line("x")]);
    await engine.saveSettings(await engine.loadSettings());
    expect((await engine.listScripts()).scripts.map((s) => s.id)).toEqual(["a1"]);
    expect((await engine.listIdeas()).ideas).toEqual([]);
  });
});
