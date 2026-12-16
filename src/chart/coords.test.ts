import { describe, expect, it } from "vitest";
import { distToSegment, logicalToTime, logicalToX, timeToLogical } from "./coords";
import { searchPairs } from "../components/SymbolSearch";

const times = [1000, 1060, 1120, 1180]; // 1-minute bars

describe("time ↔ bar index", () => {
  it("maps bar times to their index and back", () => {
    times.forEach((t, i) => {
      expect(timeToLogical(times, 60, t)).toBe(i);
      expect(logicalToTime(times, 60, i)).toBe(t);
    });
  });

  it("works between bars, before the first and after the last (the future)", () => {
    expect(timeToLogical(times, 60, 1090)).toBe(1.5);
    expect(timeToLogical(times, 60, 880)).toBe(-2);
    expect(timeToLogical(times, 60, 1300)).toBe(5);
    expect(logicalToTime(times, 60, 5)).toBe(1300);
    expect(logicalToTime(times, 60, -2)).toBe(880);
  });

  it("a drawing made on 1m lands on the same moment on 5m", () => {
    const fiveMin = [0, 300, 600, 900];
    const t = 450; // drawn at 00:07:30
    expect(logicalToTime(fiveMin, 300, timeToLogical(fiveMin, 300, t))).toBe(t);
  });
});

describe("bar index → pixel x", () => {
  // Like lightweight-charts: whole bars only (a fractional index gives 0), 10 px apart, bar 0 at x = 100.
  const chartX = (logical: number) => (Number.isInteger(logical) ? 100 + logical * 10 : 0);

  it("a whole bar is where the chart puts it", () => {
    expect(logicalToX(chartX, 3)).toBe(130);
    expect(logicalToX(chartX, -2)).toBe(80);
  });

  it("a time between two bars lands between them, not at the left edge", () => {
    // A 1h drawing at 10:00 on a 4h chart: bar 999.5.
    expect(logicalToX(chartX, 999.5)).toBeCloseTo(10095);
    expect(logicalToX(chartX, 2.25)).toBeCloseTo(122.5);
    expect(logicalToX(chartX, -0.75)).toBeCloseTo(92.5);
  });

  it("is null when the chart has no bars", () => {
    expect(logicalToX(() => null, 2.5)).toBeNull();
  });
});

describe("hit distance", () => {
  it("measures to the nearest point of a segment", () => {
    expect(distToSegment({ x: 5, y: 3 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(3);
    expect(distToSegment({ x: 13, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBe(5);
  });
});

describe("pair search", () => {
  const pairs = [
    { symbol: "BTCTRY", base: "BTC", quote: "TRY", name: "Bitcoin", tickSize: 1, stepSize: 0 },
    { symbol: "BTCUSDT", base: "BTC", quote: "USDT", name: "Bitcoin", tickSize: 0.01, stepSize: 0 },
    { symbol: "WBTCBTC", base: "WBTC", quote: "BTC", name: "Wrapped Bitcoin", tickSize: 0.0001, stepSize: 0 },
    { symbol: "ETHBTC", base: "ETH", quote: "BTC", name: "Ethereum", tickSize: 0.00001, stepSize: 0 },
  ];

  it("puts the main USDT pair first", () => {
    expect(searchPairs(pairs, "btc").map((p) => p.symbol)).toEqual(["BTCUSDT", "BTCTRY", "ETHBTC", "WBTCBTC"]);
  });

  it("accepts BTC/USDT and btc usdt", () => {
    expect(searchPairs(pairs, "btc/usdt")[0].symbol).toBe("BTCUSDT");
    expect(searchPairs(pairs, "btc usdt")[0].symbol).toBe("BTCUSDT");
  });

  it("finds pairs by full name", () => {
    expect(searchPairs(pairs, "bitcoin").map((p) => p.symbol)).toEqual(["BTCUSDT", "BTCTRY", "WBTCBTC"]);
    expect(searchPairs(pairs, "ethereum")[0].symbol).toBe("ETHBTC");
  });
});
