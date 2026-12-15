// Runner output → chart data: gaps, colours, markers and how much to redraw.

import { describe, expect, it } from "vitest";
import type { Marker } from "../indicators/contract";
import { drawingPalette, THEMES } from "../theme";
import {
  autoPrecision,
  plotColor,
  plotWidth,
  plotsSignature,
  resolveColor,
  toChartMarkers,
  toSeriesData,
  updatePlan,
  withOpacity,
} from "./indicatorData";

const dark = drawingPalette(THEMES.dark);
const light = drawingPalette(THEMES.light);

describe("colours", () => {
  it("teaktree colour names follow the theme", () => {
    expect(resolveColor("blue", dark)).toBe(THEMES.dark.link);
    expect(resolveColor("blue", light)).toBe(THEMES.light.link);
    expect(resolveColor("default", dark)).toBe(THEMES.dark["text-primary"]);
    expect(resolveColor("red", light)).toBe(THEMES.light.down);
    expect(resolveColor("amber", dark)).toBe(THEMES.dark.amber);
    expect(resolveColor("violet", light)).toBe(THEMES.light.violet);
    expect(resolveColor("green", dark)).toBe(THEMES.dark.up);
  });

  it("hex and rgb colours pass through unchanged", () => {
    for (const c of ["#fff", "#ff8800", "#ff880080", "rgb(1, 2, 3)", "rgba(10,20,30,0.5)"]) {
      expect(resolveColor(c, dark)).toBe(c);
    }
  });

  it("anything the chart can't read falls back to the default colour", () => {
    for (const c of ["", "bluee", "orange", "#12345", "url(x)", "rgb(1,2)", "expression(alert(1))"]) {
      expect(resolveColor(c, dark)).toBe(dark.default);
    }
  });

  it("histograms are painted lighter than lines", () => {
    expect(plotColor({ color: "#ff0000", kind: "line" }, dark)).toBe("#ff0000");
    expect(plotColor({ color: "#ff0000", kind: "histogram" }, dark)).toBe("rgba(255, 0, 0, 0.6)");
    expect(withOpacity("#0f0", 0.5)).toBe("rgba(0, 255, 0, 0.5)");
  });

  it("the trader's line colour wins over the script's and follows the theme", () => {
    expect(plotColor({ color: "#ff0000", kind: "line" }, dark, { color: "blue" })).toBe(dark.blue);
    expect(plotColor({ color: "blue", kind: "line" }, dark, { width: 3 })).toBe(dark.blue); // no colour set: the script's
    expect(plotWidth(undefined)).toBe(2);
    expect(plotWidth({ width: 1 })).toBe(1);
    expect(withOpacity("rgb(1, 2, 3)", 0.5)).toBe("rgb(1, 2, 3)");
  });
});

describe("series data", () => {
  it("one point per candle; null and non-finite values are gaps", () => {
    expect(toSeriesData([10, 20, 30, 40], [null, 1.5, Number.NaN, Infinity])).toEqual([
      { time: 10 },
      { time: 20, value: 1.5 },
      { time: 30 },
      { time: 40 },
    ]);
  });

  it("missing values at the end are gaps; extra values are ignored", () => {
    expect(toSeriesData([10, 20], [5])).toEqual([{ time: 10, value: 5 }, { time: 20 }]);
    expect(toSeriesData([10], [5, 6, 7])).toEqual([{ time: 10, value: 5 }]);
  });

  it("an own pane shows about four significant digits", () => {
    expect(autoPrecision([{ values: [null, 30, 70.123] }])).toBe(2);
    expect(autoPrecision([{ values: [0.00012, -0.0001] }])).toBe(7);
    expect(autoPrecision([{ values: [45_000] }])).toBe(2);
    expect(autoPrecision([{ values: [null] }])).toBe(2);
    expect(autoPrecision([{ values: [1e-15] }])).toBe(10);
  });
});

describe("markers", () => {
  const m = (time: number, extra: Partial<Marker> = {}): Marker => ({
    time,
    position: "above",
    shape: "arrowDown",
    color: "red",
    ...extra,
  });

  it("merges every indicator's markers, sorted by time, colours for the theme", () => {
    const out = toChartMarkers([[m(30), m(10, { position: "below", shape: "arrowUp", color: "green", text: "Buy" })], [m(20)]], [10, 20, 30], dark);
    expect(out).toEqual([
      { time: 10, position: "belowBar", shape: "arrowUp", color: dark.green, text: "Buy" },
      { time: 20, position: "aboveBar", shape: "arrowDown", color: dark.red },
      { time: 30, position: "aboveBar", shape: "arrowDown", color: dark.red },
    ]);
  });

  it("drops markers on times that are not candles", () => {
    expect(toChartMarkers([[m(15), m(20)]], [10, 20], dark).map((x) => x.time)).toEqual([20]);
  });

  it("markers on the same candle keep the script's order", () => {
    const out = toChartMarkers([[m(10, { text: "a" }), m(10, { text: "b" })], [m(10, { text: "c" })]], [10], dark);
    expect(out.map((x) => x.text)).toEqual(["a", "b", "c"]);
  });
});

describe("what to redraw", () => {
  it("same candles, newest changed: only the last point", () => {
    expect(updatePlan([1, 2, 3], [1, 2, 3])).toBe("last");
  });

  it("one new candle: append it", () => {
    expect(updatePlan([1, 2, 3], [1, 2, 3, 4])).toBe("append");
  });

  it("older history, a jump or the first draw: everything", () => {
    expect(updatePlan([2, 3], [1, 2, 3])).toBe("full");
    expect(updatePlan([1, 2, 3], [1, 2, 3, 4, 5])).toBe("full");
    expect(updatePlan([], [1])).toBe("full");
    expect(updatePlan([1, 2, 3], [1, 2, 4])).toBe("full");
    expect(updatePlan([1, 2, 3], [])).toBe("full");
  });

  it("the series are rebuilt only when the plots' shape changes", () => {
    const a = plotsSignature([{ id: "p0", kind: "line", pane: "own" }]);
    expect(plotsSignature([{ id: "p0", kind: "line", pane: "own" }])).toBe(a);
    expect(plotsSignature([{ id: "p0", kind: "histogram", pane: "own" }])).not.toBe(a);
    expect(plotsSignature([{ id: "p0", kind: "line", pane: "price" }])).not.toBe(a);
    expect(plotsSignature([])).not.toBe(a);
  });
});
