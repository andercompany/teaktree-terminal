import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Trade } from "../data/source";
import { CACHE_PAGES, CONCURRENCY, LIVE_MS, MAX_PAGES, PAGE, SETTLE_MS, TradeHistory } from "./history";
import { volumeProfileFromTrades } from "./profile";

const T0 = 1_765_000_000_000; // unix ms

/**
 * A fake exchange: trade id i at T0 + i ms (one a millisecond), price 100 + (i % 3),
 * qty 1. `last` is the newest id and can grow, like a live market.
 */
function fakeSource(opts: { first?: number; last?: number } = {}) {
  const state = { first: opts.first ?? 0, last: opts.last ?? 4999, calls: [] as string[], fail: false, open: 0, most: 0 };
  const trade = (id: number): Trade => ({ id, time: T0 + id, price: 100 + (id % 3), qty: 1, side: "buy" });
  const later = () => new Promise((r) => setTimeout(r, 1));
  const source = {
    async tradesFrom(_s: string, fromId: number, limit = 1000) {
      state.calls.push(`page ${fromId / PAGE}`);
      state.open++;
      state.most = Math.max(state.most, state.open);
      await later();
      state.open--;
      if (state.fail) throw new Error("Binance answered 429");
      const out: Trade[] = [];
      for (let id = Math.max(fromId, state.first); id < fromId + limit && id <= state.last; id++) out.push(trade(id));
      return out;
    },
    async firstTradeAt(_s: string, time: number) {
      state.calls.push("lookup");
      await later();
      const id = Math.max(state.first, Math.ceil(time - T0));
      return id <= state.last && T0 + id < time + 3_600_000 ? trade(id) : null;
    },
    async recentTrades(_s: string, limit = 500) {
      state.calls.push("latest");
      await later();
      return limit ? [trade(state.last)] : [];
    },
  };
  return { source, state };
}

let now = T0 + 10_000_000;
let changes = 0;
const make = (src: ReturnType<typeof fakeSource>["source"]) =>
  new TradeHistory(src, () => changes++, { now: () => now });

/** Lets timers and fetches run until nothing changes. */
async function settle() {
  for (let i = 0; i < 50; i++) await vi.advanceTimersByTimeAsync(SETTLE_MS);
}

beforeEach(() => {
  vi.useFakeTimers();
  now = T0 + 10_000_000;
  changes = 0;
});
afterEach(() => vi.useRealTimers());

describe("trade history: exact profile", () => {
  it("waits for the view to settle, then loads the pages and counts each trade in its own row", async () => {
    const { source, state } = fakeSource();
    const h = make(source);
    // Trades 1500 … 3499: 2000 trades over three pages.
    expect(h.profile("BTCUSDT", T0 + 1500, T0 + 3500, 1)).toEqual({ kind: "loading", done: 0, total: 0 });
    expect(state.calls).toEqual([]); // nothing until the view stays put
    await settle();
    const r = h.profile("BTCUSDT", T0 + 1500, T0 + 3500, 1);
    expect(r.kind).toBe("exact");
    if (r.kind !== "exact") return;
    expect(r.trades).toBe(2000);
    expect(r.profile!.rows.map((x) => x.volume)).toEqual([667, 667, 666]); // prices 100, 101, 102
    expect(r.profile!.total).toBe(2000);
    expect(state.calls.filter((c) => c.startsWith("page")).sort()).toEqual(["page 1", "page 2", "page 3"]);
    expect(changes).toBeGreaterThan(0);
  });

  it("is the same as summing the trades by hand", () => {
    const pages = [{ price: [100.5, 101.2, 100.9, 103], qty: [2, 1, 3, 0.5], n: 4 }];
    const p = volumeProfileFromTrades(pages, 1)!;
    expect(p.rows).toEqual([
      { price: 100, volume: 5 },
      { price: 101, volume: 1 },
      { price: 102, volume: 0 },
      { price: 103, volume: 0.5 },
    ]);
    expect(p.poc).toBe(100.5);
    expect(volumeProfileFromTrades(pages, 1, (_p, i) => i === 1)!.total).toBe(1);
    expect(volumeProfileFromTrades([], 1)).toBeNull();
  });

  it("keeps pages, so scrolling back over a range fetches nothing", async () => {
    const { source, state } = fakeSource();
    const h = make(source);
    h.profile("X", T0, T0 + 2000, 1);
    await settle();
    h.profile("X", T0 + 3000, T0 + 4000, 1);
    await settle();
    const before = state.calls.filter((c) => c.startsWith("page")).length;
    h.profile("X", T0 + 100, T0 + 1900, 1);
    await settle();
    expect(h.profile("X", T0 + 100, T0 + 1900, 1).kind).toBe("exact");
    expect(state.calls.filter((c) => c.startsWith("page")).length).toBe(before);
  });

  it("does not look anything up while the view keeps moving", async () => {
    const { source, state } = fakeSource();
    const h = make(source);
    for (let i = 0; i < 20; i++) {
      h.profile("X", T0 + i, T0 + 2000 + i, 1);
      await vi.advanceTimersByTimeAsync(SETTLE_MS / 2);
    }
    expect(state.calls).toEqual([]);
  });

  it("fetches at most CONCURRENCY pages at once, newest first", async () => {
    const { source, state } = fakeSource({ last: 20 * PAGE - 1 });
    const h = make(source);
    h.profile("X", T0, T0 + 20 * PAGE, 1);
    await vi.advanceTimersByTimeAsync(SETTLE_MS + 10);
    h.profile("X", T0, T0 + 20 * PAGE, 1);
    await settle();
    expect(state.most).toBe(CONCURRENCY);
    expect(state.calls.find((c) => c.startsWith("page"))).toBe("page 19");
  });

  it("too many trades on screen: nothing fetched, the count is reported", async () => {
    const { source, state } = fakeSource({ last: (MAX_PAGES + 5) * PAGE });
    const h = make(source);
    h.profile("X", T0, T0 + (MAX_PAGES + 5) * PAGE, 1);
    await settle();
    expect(h.profile("X", T0, T0 + (MAX_PAGES + 5) * PAGE, 1)).toEqual({ kind: "too-many", trades: (MAX_PAGES + 5) * PAGE });
    expect(state.calls.some((c) => c.startsWith("page"))).toBe(false);
  });

  it("a range with no trades is an exact, empty profile", async () => {
    const { source } = fakeSource({ first: 9000, last: 9999 });
    const h = make(source);
    // Nothing until 9000; the range ends at 2000 and its end lookup lands on 9000 too.
    h.profile("X", T0, T0 + 2000, 1);
    await settle();
    expect(h.profile("X", T0, T0 + 2000, 1)).toEqual({ kind: "exact", profile: null, trades: 0 });
  });

  it("a failed fetch is reported, then tried again", async () => {
    const { source, state } = fakeSource();
    const h = make(source);
    state.fail = true;
    h.profile("X", T0, T0 + 2000, 1);
    await settle();
    expect(h.profile("X", T0, T0 + 2000, 1)).toEqual({ kind: "failed", error: "Binance answered 429" });
    state.fail = false;
    now += 10_000;
    h.profile("X", T0, T0 + 2000, 1);
    await settle();
    expect(h.profile("X", T0, T0 + 2000, 1).kind).toBe("exact");
  });

  it("a live view picks up new trades: the newest page is fetched again, then the next once it fills", async () => {
    const { source, state } = fakeSource({ last: 1499 });
    now = T0 + 1500;
    const h = make(source);
    const live = () => h.profile("X", T0, T0 + 60_000, 1); // the range ends in the future
    live();
    await settle();
    let r = live();
    expect(r.kind === "exact" && r.trades).toBe(1500);

    state.last = 2200; // 701 new trades: page 1 fills, page 2 starts
    now += LIVE_MS;
    live();
    await settle();
    now += LIVE_MS;
    live();
    await settle();
    r = live();
    expect(r.kind === "exact" && r.trades).toBe(2201);
  });

  it("keeps at most CACHE_PAGES pages, dropping the least recently used", async () => {
    const { source, state } = fakeSource({ last: (CACHE_PAGES + 50) * PAGE });
    const h = make(source);
    for (let start = 0; start < CACHE_PAGES + 50; start += 100) {
      h.profile("X", T0 + start * PAGE, T0 + (start + 100) * PAGE, 1);
      await settle();
    }
    state.calls = [];
    h.profile("X", T0, T0 + 100 * PAGE, 1); // the first pages were dropped
    await settle();
    expect(state.calls.filter((c) => c.startsWith("page")).length).toBeGreaterThan(0);
  });
});
