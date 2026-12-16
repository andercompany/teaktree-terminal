import { describe, expect, it } from "vitest";
import type { Candle } from "../data/source";
import { floorToStep, openPnl, positionOutcome, positionStats } from "./positions";

const p = (time: number, price: number) => ({ time, price });
const settings = { accountSize: 10_000, riskPct: 1 };

describe("position maths: the worked example in the spec, row by row", () => {
  // Long: entry 100, stop 95, target 115, account 10,000 USDT, risk 1%.
  const s = positionStats("long", [p(0, 100), p(10, 95), p(10, 115)], settings, 0.00001);

  it("risk amount = account × risk % = 10,000 × 0.01 = 100", () => expect(s.riskAmount).toBe(100));
  it("risk per unit = entry − stop = 100 − 95 = 5", () => expect(s.riskPerUnit).toBe(5));
  it("position size = risk amount ÷ risk per unit = 100 ÷ 5 = 20", () => expect(s.size).toBe(20));
  it("position value = size × entry = 20 × 100 = 2,000", () => expect(s.value).toBe(2000));
  it("reward per unit = target − entry = 115 − 100 = 15", () => expect(s.rewardPerUnit).toBe(15));
  it("reward amount = size × reward per unit = 20 × 15 = 300", () => expect(s.gainAtTarget).toBe(300));
  it("loss at stop = size × risk per unit = 20 × 5 = 100", () => expect(s.lossAtStop).toBe(100));
  it("risk : reward = 15 ÷ 5 = 3.0", () => expect(s.rr).toBe(3));
  it("stop distance = 5 ÷ 100 = 5.00%", () => expect(s.stopPct).toBe(5));
  it("target distance = 15 ÷ 100 = 15.00%", () => expect(s.targetPct).toBe(15));
  it("open P&L at 104 = 20 × (104 − 100) = +80", () => expect(openPnl(s, 104)).toBe(80));
});

describe("position maths: short and rounding", () => {
  it("a short mirrors the long: entry 100, stop 105, target 85", () => {
    const s = positionStats("short", [p(0, 100), p(10, 105), p(10, 85)], settings, 0.00001);
    expect(s).toMatchObject({ riskPerUnit: 5, rewardPerUnit: 15, size: 20, rr: 3, lossAtStop: 100, gainAtTarget: 300 });
    expect(openPnl(s, 96)).toBe(80); // price fell 4: a short gains 20 × 4
    expect(openPnl(s, 103)).toBe(-60);
  });

  it("size rounds DOWN to the quantity step, so the real loss never exceeds the risk", () => {
    // 100 ÷ 3 = 33.333… → step 0.01 → 33.33; loss at stop 33.33 × 3 = 99.99 ≤ 100
    const s = positionStats("long", [p(0, 100), p(10, 97), p(10, 106)], settings, 0.01);
    expect(s.size).toBe(33.33);
    expect(s.lossAtStop).toBeCloseTo(99.99, 10);
    expect(s.lossAtStop).toBeLessThanOrEqual(s.riskAmount);
  });

  it("a whole-unit step rounds down to whole units", () => {
    // BTC at 60,000, stop 59,000: 100 ÷ 1,000 = 0.1 → step 1 → 0
    expect(positionStats("long", [p(0, 60000), p(10, 59000), p(10, 62000)], settings, 1).size).toBe(0);
  });

  it("floorToStep survives floating-point noise", () => {
    expect(floorToStep(0.3 / 0.1, 1)).toBe(3);
    expect(floorToStep(0.7, 0.1)).toBe(0.7);
    expect(floorToStep(12.3456, 0)).toBe(12.3456); // unknown step: not rounded
  });
});

describe("position outcome", () => {
  const H = 3600;
  const c = (i: number, low: number, high: number): Candle => ({ time: i * H, open: 100, high, low, close: 100, volume: 1, buyVolume: 0.5 });
  const long = [p(1 * H, 100), p(5 * H, 95), p(5 * H, 110)];

  it("target first", () => {
    expect(positionOutcome("long", long, [c(0, 80, 120), c(1, 98, 102), c(2, 97, 111), c(3, 90, 100)])).toBe("target");
  });

  it("stop first", () => {
    expect(positionOutcome("long", long, [c(1, 98, 102), c(2, 94, 103), c(3, 100, 120)])).toBe("stop");
  });

  it("one candle touching both is 'both', never guessed", () => {
    expect(positionOutcome("long", long, [c(1, 98, 102), c(2, 90, 115)])).toBe("both");
  });

  it("waits for price to touch the entry: a stop below an unfilled entry is not a loss", () => {
    // Price sits at 90–94 (below the stop) and never reaches the entry at 100.
    expect(positionOutcome("long", long, [c(1, 90, 94), c(2, 91, 93)])).toBe("waiting");
    // Then it rises through 100 (fill) and on to 110 (target).
    expect(positionOutcome("long", long, [c(1, 90, 94), c(2, 96, 101), c(3, 104, 111)])).toBe("target");
  });

  it("candles before the start or after the end are ignored", () => {
    expect(positionOutcome("long", long, [c(0, 50, 200), c(1, 98, 102), c(6, 50, 200)])).toBe("expired");
  });

  it("open while the window runs, expired once a candle after the end exists", () => {
    expect(positionOutcome("long", long, [c(1, 98, 102), c(5, 98, 102)])).toBe("open");
    expect(positionOutcome("long", long, [c(1, 98, 102), c(5, 98, 102), c(6, 98, 102)])).toBe("expired");
    expect(positionOutcome("long", long, [c(1, 90, 94), c(6, 90, 94)])).toBe("expired"); // never filled
  });

  it("a short hits its target when price falls", () => {
    const short = [p(1 * H, 100), p(5 * H, 105), p(5 * H, 90)];
    expect(positionOutcome("short", short, [c(1, 98, 102), c(2, 89, 101)])).toBe("target");
  });
});
