import { describe, expect, it } from "vitest";
import type { InputSpec } from "../indicators/contract";
import { formatValue, legendTitle, NO_VALUE, valueAt, valueIndex } from "./legendValues";

describe("which candle the legend reads", () => {
  const times = [100, 200, 300, 400];

  it("the candle under the mouse", () => {
    expect(valueIndex(times, 100)).toBe(0);
    expect(valueIndex(times, 300)).toBe(2);
    expect(valueIndex(times, 400)).toBe(3);
  });

  it("the newest candle when the mouse is off the chart", () => {
    expect(valueIndex(times, null)).toBe(3);
  });

  it("between candles: the one before; past the end: the newest; before the start: none", () => {
    expect(valueIndex(times, 250)).toBe(1);
    expect(valueIndex(times, 9999)).toBe(3);
    expect(valueIndex(times, 50)).toBe(-1);
    expect(valueIndex([], null)).toBe(-1);
    expect(valueIndex([], 100)).toBe(-1);
  });
});

describe("the value shown", () => {
  it("in the plot's decimals", () => {
    expect(formatValue(61234.5, 2)).toBe("61234.50");
    expect(formatValue(54.123456, 2)).toBe("54.12");
    expect(formatValue(0.00012346, 7)).toBe("0.0001235");
    expect(formatValue(42, 0)).toBe("42");
  });

  it("missing values show a dash, never NaN or a crash", () => {
    expect(formatValue(null, 2)).toBe(NO_VALUE);
    expect(formatValue(undefined, 2)).toBe(NO_VALUE);
    expect(formatValue(NaN, 2)).toBe(NO_VALUE);
    expect(formatValue(Infinity, 2)).toBe(NO_VALUE);
  });

  it("no '-0.00'", () => {
    expect(formatValue(-0.0001, 2)).toBe("0.00");
    expect(formatValue(-0.01, 2)).toBe("-0.01");
  });

  it("value at a candle: warm-up gaps and out-of-range are no value", () => {
    const values = [null, NaN, 3, 4];
    expect(valueAt(values, 0)).toBeNull();
    expect(valueAt(values, 1)).toBeNull();
    expect(valueAt(values, 2)).toBe(3);
    expect(valueAt(values, -1)).toBeNull();
    expect(valueAt(values, 4)).toBeNull();
  });
});

describe("row title", () => {
  const specs: InputSpec[] = [
    { id: "length", title: "Length", type: "number", default: 14 },
    { id: "src", title: "Source", type: "choice", default: "close", options: ["close", "open"] },
    { id: "color", title: "Colour", type: "color", default: "violet" },
    { id: "lines", title: "Lines", type: "bool", default: true },
  ];

  it("name + numbers and choices, saved value over the default", () => {
    expect(legendTitle("RSI", specs, {})).toBe("RSI 14 close");
    expect(legendTitle("RSI", specs, { length: 21, src: "open", color: "red" })).toBe("RSI 21 open");
  });

  it("a script with no name or settings still has a title", () => {
    expect(legendTitle("  ", [], {})).toBe("Indicator");
    expect(legendTitle("EMA", [], {})).toBe("EMA");
  });
});
