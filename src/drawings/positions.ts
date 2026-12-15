// The maths behind the long and short position tools. Pure: points, settings
// and candles in, numbers out. Same formula as the teaktree app's position
// size (lib/trading/calc.ts): risk amount ÷ risk per unit, rounded DOWN so the
// real risk never exceeds the setting.

import type { Candle } from "../data/source";
import type { Point, PositionKind } from "./model";

export interface RiskSettings {
  /** In the pair's quote currency. */
  accountSize: number;
  /** Percent, e.g. 1 = 1%. */
  riskPct: number;
}

export interface PositionStats {
  side: PositionKind;
  entry: number;
  stop: number;
  target: number;
  /** Price distance from entry to stop, always positive. */
  riskPerUnit: number;
  /** Price distance from entry to target, always positive. */
  rewardPerUnit: number;
  /** Reward per unit ÷ risk per unit. */
  rr: number;
  /** Distance to stop as a % of entry. */
  stopPct: number;
  /** Distance to target as a % of entry. */
  targetPct: number;
  /** Account size × risk %: the most this trade may lose. */
  riskAmount: number;
  /** Units to buy or sell, rounded down to the pair's quantity step. */
  size: number;
  /** Size × entry, in quote currency. */
  value: number;
  /** What hitting the stop loses (≤ risk amount, because size rounds down). */
  lossAtStop: number;
  /** What hitting the target gains. */
  gainAtTarget: number;
}

/** Decimals of a quantity step like 0.00001 (5). */
const stepDecimals = (step: number) => Math.max(0, Math.min(12, Math.round(-Math.log10(step))));

/** Rounds down to the step; step 0 means unknown, so no rounding. */
export function floorToStep(qty: number, step: number): number {
  if (!(step > 0)) return qty;
  // The small nudge stops 0.3 / 0.1 = 2.9999999 from flooring to 2.
  const n = Math.floor(qty / step + 1e-9);
  return Number((n * step).toFixed(stepDecimals(step)));
}

export function positionStats(
  side: PositionKind,
  [entryPt, stopPt, targetPt]: Point[],
  settings: RiskSettings,
  stepSize: number,
): PositionStats {
  const entry = entryPt.price;
  const stop = stopPt.price;
  const target = targetPt.price;
  const riskPerUnit = Math.abs(entry - stop);
  const rewardPerUnit = Math.abs(target - entry);
  const riskAmount = (settings.accountSize * settings.riskPct) / 100;
  const size = riskPerUnit > 0 ? floorToStep(riskAmount / riskPerUnit, stepSize) : 0;
  return {
    side,
    entry,
    stop,
    target,
    riskPerUnit,
    rewardPerUnit,
    rr: riskPerUnit > 0 ? rewardPerUnit / riskPerUnit : 0,
    stopPct: entry !== 0 ? (riskPerUnit / entry) * 100 : 0,
    targetPct: entry !== 0 ? (rewardPerUnit / entry) * 100 : 0,
    riskAmount,
    size,
    value: size * entry,
    lossAtStop: size * riskPerUnit,
    gainAtTarget: size * rewardPerUnit,
  };
}

/** Profit (+) or loss (−) at a price, in quote currency. */
export function openPnl(s: PositionStats, price: number): number {
  return s.size * (s.side === "long" ? price - s.entry : s.entry - price);
}

/**
 * What happened to the idea. The trade only starts once a candle touches the
 * entry price (like a limit order), so a tool drawn away from the price waits.
 * A stop or target touched inside the fill candle counts (the safer reading).
 * - waiting: the window is running, price hasn't reached the entry yet
 * - open: filled, running, nothing hit yet
 * - target / stop: which one price touched first after the fill
 * - both: one candle touched both, so the order is unknown (never guessed)
 * - expired: the window ended with nothing hit (filled or not)
 */
export type Outcome = "waiting" | "open" | "target" | "stop" | "both" | "expired";

export function positionOutcome(side: PositionKind, [entryPt, stopPt, targetPt]: Point[], candles: Candle[]): Outcome {
  const start = entryPt.time;
  const end = stopPt.time;
  let filled = false;
  for (const c of candles) {
    if (c.time < start) continue;
    if (c.time > end) break;
    if (!filled) {
      if (c.low > entryPt.price || c.high < entryPt.price) continue;
      filled = true;
    }
    const hitStop = side === "long" ? c.low <= stopPt.price : c.high >= stopPt.price;
    const hitTarget = side === "long" ? c.high >= targetPt.price : c.low <= targetPt.price;
    if (hitStop && hitTarget) return "both";
    if (hitStop) return "stop";
    if (hitTarget) return "target";
  }
  // The candle that opens at `end` is the window's last; once a newer one exists, the window is over.
  const newest = candles.length ? candles[candles.length - 1].time : -Infinity;
  if (newest > end) return "expired";
  return filled ? "open" : "waiting";
}

/** Where a new position tool puts its stop and target: 2% risk, 2:1 reward. */
export const DEFAULT_STOP_PCT = 2;
export const DEFAULT_RR = 2;
/** A new position tool lasts this many bars. */
export const DEFAULT_BARS = 30;

export function defaultPosition(side: PositionKind, at: Point, barSeconds: number): Point[] {
  const dir = side === "long" ? 1 : -1;
  const risk = (at.price * DEFAULT_STOP_PCT) / 100;
  const end = at.time + DEFAULT_BARS * barSeconds;
  return [at, { time: end, price: at.price - dir * risk }, { time: end, price: at.price + dir * risk * DEFAULT_RR }];
}
