// Real trades for the exact volume profile. Binance numbers its trades with
// no gaps, so the trades between two times are a run of ids, fetched in pages
// of PAGE ids (page k = ids k×PAGE … k×PAGE + PAGE − 1), several side by side.
// Pages are kept between views (most recently used first, at most
// CACHE_PAGES), so scrolling back over a range costs nothing. A view that
// needs more than MAX_PAGES pages is not fetched: the screen keeps the
// estimate from candles and says why.

import type { MarketSource, Trade } from "../data/source";
import { volumeProfileFromTrades, type Profile, type TradeColumns } from "./profile";

export const PAGE = 1000;
/** Most trades one view fetches: 300 pages, 300,000 trades (about 10 hours of BTCUSDT on a quiet day). */
export const MAX_PAGES = 300;
/** Pages fetched at once. Each costs 4 of Binance's 6,000 weight a minute. */
export const CONCURRENCY = 6;
/** Pages kept in memory, across pairs: about 16 MB. */
export const CACHE_PAGES = 800;
/** A view must stay put this long before its range is looked up, so scrolling does not fire requests. */
export const SETTLE_MS = 250;
/** How often the newest page is fetched again while the view reaches the live candle. */
export const LIVE_MS = 2000;
/** Wait after a failed request before trying again. */
export const RETRY_MS = 5000;

type HistorySource = Pick<MarketSource, "tradesFrom" | "firstTradeAt" | "recentTrades">;

interface Page extends TradeColumns {
  price: Float64Array;
  qty: Float32Array;
  time: Float64Array;
  /** A full page never changes; the newest page is fetched again until it is. */
  full: boolean;
  fetchedAt: number;
}

export type ExactProfile =
  | { kind: "exact"; profile: Profile | null; trades: number }
  /** done / total pages; total is 0 while the range is still being looked up. */
  | { kind: "loading"; done: number; total: number }
  | { kind: "too-many"; trades: number }
  | { kind: "failed"; error: string };

interface Range {
  key: string;
  symbol: string;
  from: number;
  to: number;
  /** First and last page, once known. */
  pages?: [number, number];
  trades?: number;
  live: boolean;
  error?: string;
  failedAt?: number;
}

const pageOf = (id: number) => Math.floor(id / PAGE);

function toPage(trades: Trade[], start: number, now: number): Page {
  // Keep only the page's own ids, in id order (the source sends them oldest first).
  const own = trades.filter((t) => t.id >= start && t.id < start + PAGE);
  const page: Page = {
    time: new Float64Array(own.length),
    price: new Float64Array(own.length),
    qty: new Float32Array(own.length),
    n: own.length,
    full: own.length === PAGE,
    fetchedAt: now,
  };
  own.forEach((t, i) => {
    page.time[i] = t.time;
    page.price[i] = t.price;
    page.qty[i] = t.qty;
  });
  return page;
}

export interface TradeHistoryOptions {
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export class TradeHistory {
  private pages = new Map<string, Page>();
  private inFlight = new Set<string>();
  private queue: { symbol: string; page: number }[] = [];
  private running = 0;
  private view: Range | null = null;
  private settle: unknown;
  private result: { key: string; rowSize: number; version: number; value: ExactProfile } | null = null;
  /** Bumped when pages arrive, so a cached result knows it is stale. */
  private version = 0;
  private readonly now: () => number;
  private readonly setTimer: (fn: () => void, ms: number) => unknown;
  private readonly clearTimer: (t: unknown) => void;

  /** onChange: something new to show; the screen asks again. */
  constructor(
    private source: HistorySource,
    private onChange: () => void,
    opts: TradeHistoryOptions = {},
  ) {
    this.now = opts.now ?? Date.now;
    this.setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    this.clearTimer = opts.clearTimer ?? ((t) => clearTimeout(t as ReturnType<typeof setTimeout>));
  }

  /**
   * The exact profile of `symbol` between `from` and `to` (unix ms, to
   * excluded), or how far it is. Cheap to call on every frame: it only starts
   * work when the range changes, and calls onChange when there is news.
   */
  profile(symbol: string, from: number, to: number, rowSize: number): ExactProfile {
    const key = `${symbol}|${from}|${to}`;
    const live = to > this.now();
    if (this.view?.key !== key) {
      this.view = { key, symbol, from, to, live };
      this.result = null;
      this.clearTimer(this.settle);
      const view = this.view;
      this.settle = this.setTimer(() => void this.resolve(view), SETTLE_MS);
    }
    const v = this.view;
    if (v.error) {
      if (this.now() - (v.failedAt ?? 0) >= RETRY_MS) {
        v.error = undefined;
        void this.resolve(v);
      } else return { kind: "failed", error: v.error };
    }
    if (!v.pages) return { kind: "loading", done: 0, total: 0 };
    if (v.live && v.pages[1] - v.pages[0] + 1 <= MAX_PAGES) this.keepLive(v); // may add the next page
    const [a, b] = v.pages;
    if (b - a + 1 > MAX_PAGES) return { kind: "too-many", trades: v.trades ?? (b - a + 1) * PAGE };

    if (this.result && this.result.key === key && this.result.rowSize === rowSize && this.result.version === this.version) {
      return this.result.value;
    }
    const have: Page[] = [];
    for (let k = a; k <= b; k++) {
      const p = this.get(symbol, k);
      if (p) have.push(p);
    }
    let value: ExactProfile;
    if (have.length < b - a + 1) {
      this.want(symbol, a, b);
      value = { kind: "loading", done: have.length, total: b - a + 1 };
    } else {
      const inside = (pi: number, i: number) => have[pi].time[i] >= from && have[pi].time[i] < to;
      let trades = 0;
      have.forEach((p, pi) => {
        for (let i = 0; i < p.n; i++) if (inside(pi, i)) trades++;
      });
      value = { kind: "exact", profile: volumeProfileFromTrades(have, rowSize, inside), trades };
    }
    this.result = { key, rowSize, version: this.version, value };
    return value;
  }

  /** Drops queued pages; called when the volume profile is switched off. */
  stop() {
    this.clearTimer(this.settle);
    this.queue = [];
    this.view = null;
    this.result = null;
  }

  // ---- finding the range -----------------------------------------------

  private async resolve(v: Range) {
    try {
      const first = await this.firstId(v.symbol, v.from);
      const last = v.live ? await this.latestId(v.symbol) : await this.lastIdBefore(v.symbol, v.to);
      if (this.view !== v) return;
      if (first === null || last === null || last < first) {
        v.pages = [0, -1]; // nothing traded: an empty, exact profile
        v.trades = 0;
      } else {
        v.pages = [pageOf(first), pageOf(last)];
        v.trades = last - first + 1;
        if (v.pages[1] - v.pages[0] + 1 <= MAX_PAGES) this.want(v.symbol, ...v.pages);
      }
    } catch (e) {
      if (this.view !== v) return;
      v.error = e instanceof Error ? e.message : String(e);
      v.failedAt = this.now();
    }
    this.onChange();
  }

  private ids = new Map<string, Promise<number | null>>();

  /** First trade id at or after `time`; looks up to a day ahead for a pair that trades rarely. */
  private firstId(symbol: string, time: number): Promise<number | null> {
    const key = `${symbol}|${time}`;
    let p = this.ids.get(key);
    if (!p) {
      p = (async () => {
        for (let h = 0; h < 24 && time + h * 3_600_000 <= this.now(); h++) {
          const t = await this.source.firstTradeAt(symbol, time + h * 3_600_000);
          if (t) return t.id;
        }
        return null;
      })();
      p.catch(() => this.ids.delete(key));
      this.ids.set(key, p);
    }
    return p;
  }

  private async lastIdBefore(symbol: string, time: number): Promise<number | null> {
    const next = await this.firstId(symbol, time);
    return next === null ? this.latestId(symbol) : next - 1;
  }

  private async latestId(symbol: string): Promise<number | null> {
    const [t] = await this.source.recentTrades(symbol, 1);
    return t ? t.id : null;
  }

  // ---- pages -----------------------------------------------------------

  private get(symbol: string, k: number): Page | undefined {
    const key = `${symbol}|${k}`;
    const p = this.pages.get(key);
    if (p) {
      // Most recently used last.
      this.pages.delete(key);
      this.pages.set(key, p);
    }
    return p;
  }

  private want(symbol: string, a: number, b: number) {
    this.queue = [];
    for (let k = b; k >= a; k--) {
      // Newest first: the right of the profile fills in where the price is now.
      if (!this.pages.has(`${symbol}|${k}`) && !this.inFlight.has(`${symbol}|${k}`)) this.queue.push({ symbol, page: k });
    }
    this.pump();
  }

  /** While the view reaches the live candle: fetch the newest page again, and the next one once it fills. */
  private keepLive(v: Range) {
    const [, b] = v.pages!;
    const last = this.pages.get(`${v.symbol}|${b}`);
    if (!last || this.inFlight.has(`${v.symbol}|${b}`)) return;
    if (last.full) {
      v.pages = [v.pages![0], b + 1];
      this.result = null;
      return;
    }
    if (this.now() - last.fetchedAt >= LIVE_MS) {
      this.queue.unshift({ symbol: v.symbol, page: b });
      this.pump();
    }
  }

  private pump() {
    while (this.running < CONCURRENCY && this.queue.length) {
      const { symbol, page } = this.queue.shift()!;
      const key = `${symbol}|${page}`;
      if (this.inFlight.has(key)) continue;
      this.inFlight.add(key);
      this.running++;
      this.source
        .tradesFrom(symbol, page * PAGE, PAGE)
        .then((trades) => {
          this.pages.delete(key);
          this.pages.set(key, toPage(trades, page * PAGE, this.now()));
          while (this.pages.size > CACHE_PAGES) this.pages.delete(this.pages.keys().next().value!);
          this.version++;
        })
        .catch((e) => {
          if (this.view?.symbol === symbol) {
            this.view.error = e instanceof Error ? e.message : String(e);
            this.view.failedAt = this.now();
          }
        })
        .finally(() => {
          this.inFlight.delete(key);
          this.running--;
          this.pump();
          this.onChange();
        });
    }
  }
}
