// The boundary every market-data source plugs into. The screen only talks to
// this interface, so Binance can later move into the Rust engine, and other
// sources (Coinbase, user API keys) can be added without touching the chart.

export type Timeframe = "1m" | "5m" | "15m" | "1h" | "4h" | "1d" | "1w";

export const TIMEFRAMES: { id: Timeframe; label: string; seconds: number }[] = [
  { id: "1m", label: "1m", seconds: 60 },
  { id: "5m", label: "5m", seconds: 300 },
  { id: "15m", label: "15m", seconds: 900 },
  { id: "1h", label: "1h", seconds: 3600 },
  { id: "4h", label: "4h", seconds: 14400 },
  { id: "1d", label: "1D", seconds: 86400 },
  { id: "1w", label: "1W", seconds: 604800 },
];

export const timeframeSeconds = (tf: Timeframe) => TIMEFRAMES.find((t) => t.id === tf)!.seconds;

/** One candle. time = open time, unix seconds. */
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  /** Base asset traded. */
  volume: number;
  /**
   * Base asset bought by takers (aggressive buyers); the rest of `volume` was
   * sold by takers. Delta = 2 × buyVolume − volume. Every source must fill it.
   */
  buyVolume: number;
}

export interface Pair {
  symbol: string;
  base: string;
  quote: string;
  /** Full name of the base asset, e.g. "Bitcoin". Empty when unknown. */
  name: string;
  /** Smallest price step, e.g. 0.01. */
  tickSize: number;
  /** Smallest quantity step, e.g. 0.00001. 0 when unknown (sizes are then not rounded). */
  stepSize: number;
}

/** One trade. side = the taker's side: "buy" lifted an ask, "sell" hit a bid. */
export interface Trade {
  /** Rises with every trade; the same trade has the same id in recentTrades and the live stream. */
  id: number;
  /** Unix milliseconds. */
  time: number;
  price: number;
  /** Base asset. */
  qty: number;
  side: "buy" | "sell";
}

export type FeedStatus = "connecting" | "live" | "reconnecting";

export interface MarketSource {
  name: string;
  listPairs(): Promise<Pair[]>;
  /** Up to `limit` candles, oldest first, ending before `before` (unix seconds) if given. */
  candles(symbol: string, tf: Timeframe, opts?: { before?: number; limit?: number }): Promise<Candle[]>;
  /** Live updates of the newest candle. Returns a function that stops them. */
  subscribe(
    symbol: string,
    tf: Timeframe,
    onCandle: (c: Candle) => void,
    onStatus: (s: FeedStatus) => void,
  ): () => void;
  /** The latest `limit` trades (default 500), oldest first. */
  recentTrades(symbol: string, limit?: number): Promise<Trade[]>;
  /**
   * Live trades, a batch at a time, oldest first, with the same reconnect
   * waits as `subscribe`. Trades missed while reconnecting are not replayed:
   * call recentTrades on "live" and drop repeats by id. Returns a function that stops them.
   */
  subscribeTrades(symbol: string, onTrades: (t: Trade[]) => void, onStatus: (s: FeedStatus) => void): () => void;
  /**
   * Up to `limit` trades (default and most 1000) with id ≥ `fromId`, oldest first.
   * Trade ids have no gaps, so pages of ids can be fetched side by side.
   */
  tradesFrom(symbol: string, fromId: number, limit?: number): Promise<Trade[]>;
  /** The first trade at or after `time` (unix ms) and within the hour after it; null when there is none. */
  firstTradeAt(symbol: string, time: number): Promise<Trade | null>;
}
