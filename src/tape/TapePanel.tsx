// The trade tape (Shift+T): every trade on the chart's pair as it happens,
// newest on top, buys and sells in the chart's rising and falling colours, big
// trades highlighted. Busy pairs send 50+ trades a second, so new trades are
// gathered and drawn at most once per animation frame.

import { memo, useEffect, useRef, useState, type CSSProperties } from "react";
import type { FeedStatus, MarketSource, Pair, Trade } from "../data/source";
import { addTrades, EMPTY_TAPE, joinTapes, stepDecimals, TAPE_ROWS, tapeTime, tapeValue, tradeValue, withBig, type Tape } from "./model";
import "./tape.css";

interface Props {
  source: Pick<MarketSource, "recentTrades" | "subscribeTrades">;
  /** The chart's pair: the tape follows it. */
  pair: Pair;
  /** The chart's rising and falling colours. */
  buy: string;
  sell: string;
  /** Trades worth at least this much, in the pair's quote currency, are big. */
  big: number;
  bigOnly: boolean;
  onBig(value: number): void;
  onBigOnly(on: boolean): void;
}

const STATUS_TEXT: Record<FeedStatus | "error", string> = {
  connecting: "connecting",
  live: "live",
  reconnecting: "reconnecting",
  error: "offline",
};

export function TapePanel({ source, pair, buy, sell, big, bigOnly, onBig, onBigOnly }: Props) {
  const [tape, setTape] = useState<Tape>(EMPTY_TAPE);
  const [status, setStatus] = useState<FeedStatus | "error">("connecting");
  const bigRef = useRef(big);
  bigRef.current = big;

  // Each time the stream is live (first connect and after a drop), the recent
  // list fills in what the stream missed; repeats are dropped by trade id.
  useEffect(() => {
    let alive = true;
    let pending = EMPTY_TAPE;
    let frame = 0;
    setTape(EMPTY_TAPE);
    setStatus("connecting");
    const flush = () => {
      frame = 0;
      const add = pending;
      pending = EMPTY_TAPE;
      setTape((t) => joinTapes(t, add));
    };
    const take = (trades: Trade[]) => {
      if (!alive) return;
      pending = addTrades(pending, trades, bigRef.current);
      frame ||= requestAnimationFrame(flush);
    };
    const stop = source.subscribeTrades(pair.symbol, take, (s) => {
      if (!alive) return;
      setStatus(s);
      if (s === "live") source.recentTrades(pair.symbol, TAPE_ROWS).then(take, () => alive && setStatus("error"));
    });
    return () => {
      alive = false;
      stop();
      cancelAnimationFrame(frame);
    };
  }, [source, pair.symbol]);

  useEffect(() => setTape((t) => withBig(t, big)), [big]);

  const rows = bigOnly ? tape.big : tape.all;
  const priceDecimals = stepDecimals(pair.tickSize);
  const sizeDecimals = stepDecimals(pair.stepSize);
  const colours = { "--tape-buy": buy, "--tape-sell": sell } as CSSProperties;

  return (
    <div className="tape" style={colours}>
      <div className="tape-bar">
        <span className="tape-pair">
          {pair.base}/{pair.quote}
        </span>
        <span className={`source ${status}`} title="The trade stream">
          <i /> {STATUS_TEXT[status]}
        </span>
        <span className="tape-filter">
          {/* Keyed by currency: another quote currency brings its own value. */}
          <BigInput key={pair.quote} value={big} quote={pair.quote} onChange={onBig} />
          <button
            className={bigOnly ? "chip on" : "chip"}
            aria-pressed={bigOnly}
            title="Show only trades at or above the big-trade value"
            onClick={() => onBigOnly(!bigOnly)}
          >
            Big only
          </button>
        </span>
      </div>
      <div className="tape-head" role="row">
        <span>Time</span>
        <span>Price</span>
        <span>Size</span>
        <span>{pair.quote || "Value"}</span>
      </div>
      <div className="tape-rows" role="table" aria-label={`Trades on ${pair.symbol}`}>
        {rows.length === 0 && <p className="tape-empty">{bigOnly ? "No big trades yet." : "Waiting for trades…"}</p>}
        {rows.map((_, i) => {
          const t = rows[rows.length - 1 - i];
          return <Row key={t.id} trade={t} big={tradeValue(t) >= big} priceDecimals={priceDecimals} sizeDecimals={sizeDecimals} />;
        })}
      </div>
    </div>
  );
}

const Row = memo(function Row({ trade, big, priceDecimals, sizeDecimals }: { trade: Trade; big: boolean; priceDecimals: number; sizeDecimals: number }) {
  return (
    <div className={`tape-row ${trade.side}${big ? " big" : ""}`} role="row">
      <span>{tapeTime(trade.time)}</span>
      <span>{trade.price.toFixed(priceDecimals)}</span>
      <span>{trade.qty.toFixed(sizeDecimals)}</span>
      <span>{tapeValue(tradeValue(trade))}</span>
    </div>
  );
});

/** The big-trade value. Saved as soon as it reads as a number; Enter or Esc leaves the field. */
function BigInput({ value, quote, onChange }: { value: number; quote: string; onChange(v: number): void }) {
  const [text, setText] = useState(String(value));
  return (
    <label className="tape-big" title="A trade worth at least this much is big: highlighted, and kept by Big only">
      Big ≥
      <input
        type="number"
        min={0}
        step="any"
        inputMode="decimal"
        aria-label={`Big trade value in ${quote}`}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          const v = Number(e.target.value);
          if (e.target.value.trim() !== "" && Number.isFinite(v) && v >= 0) onChange(v);
        }}
        onBlur={() => setText(String(value))}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur();
        }}
      />
      {quote}
    </label>
  );
}
