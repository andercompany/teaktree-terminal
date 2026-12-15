import { describe, expect, it } from "vitest";
import type { IndicatorUse } from "../indicators/contract";
import { groupOf, layout, moveUse, ownScale, paneGroups, PRICE_PANE, type Natural, type PlacedItem } from "./placement";

const use = (scriptId: string, pane?: string): IndicatorUse => ({ scriptId, inputs: {}, visible: true, ...(pane ? { pane } : {}) });
const N = (o: Record<string, Natural>) => new Map(Object.entries(o));

describe("where an indicator lives", () => {
  it("no saved pane: the script decides, as before phase 5", () => {
    expect(groupOf({ key: "ema", natural: "price" })).toBe(PRICE_PANE);
    expect(groupOf({ key: "rsi", natural: "own" })).toBe("rsi");
  });

  it("a saved pane wins over what the script asks for", () => {
    expect(groupOf({ key: "rsi", natural: "own", pane: "price" })).toBe(PRICE_PANE);
    expect(groupOf({ key: "ema", natural: "price", pane: "p1" })).toBe("p1");
  });

  it("panes below the candles are in list order, one per name", () => {
    const items: PlacedItem[] = [
      { key: "ema", natural: "price" },
      { key: "rsi", natural: "own" },
      { key: "macd", natural: "own", pane: "rsi" },
      { key: "vol", natural: "own" },
    ];
    expect(paneGroups(items)).toEqual(["rsi", "vol"]);
  });
});

describe("layout: panes and price scales", () => {
  it("old saved charts look exactly as before", () => {
    const l = layout([
      { key: "ema", natural: "price", plotPanes: ["price"] },
      { key: "rsi", natural: "own", plotPanes: ["own", "own", "own"] },
      { key: "macd", natural: "own", plotPanes: ["own", "own"] },
    ]);
    expect(l.groups).toEqual(["rsi", "macd"]);
    expect(l.plots.get("ema")).toEqual([{ pane: 0, scale: "right" }]);
    expect(l.plots.get("rsi")).toEqual([1, 1, 1].map((pane) => ({ pane, scale: "right" })));
    expect(l.plots.get("macd")).toEqual([2, 2].map((pane) => ({ pane, scale: "right" })));
    expect([...l.row]).toEqual([["ema", 0], ["rsi", 1], ["macd", 2]]);
  });

  it("a script with both kinds keeps its price plot on the candles when nothing is saved", () => {
    const l = layout([{ key: "mix", natural: "own", plotPanes: ["price", "own"] }]);
    expect(l.plots.get("mix")).toEqual([{ pane: 0, scale: "right" }, { pane: 1, scale: "right" }]);
    expect(l.row.get("mix")).toBe(1);
  });

  it("RSI on the candles gets its own hidden scale, so the price is not squashed", () => {
    const l = layout([{ key: "rsi", natural: "own", pane: "price", plotPanes: ["own"] }]);
    expect(l.groups).toEqual([]);
    expect(l.plots.get("rsi")).toEqual([{ pane: 0, scale: ownScale("rsi") }]);
  });

  it("two indicators in one pane: the first owns the visible scale, the second has its own", () => {
    const l = layout([
      { key: "rsi", natural: "own", plotPanes: ["own"] },
      { key: "macd", natural: "own", pane: "rsi", plotPanes: ["own"] },
    ]);
    expect(l.groups).toEqual(["rsi"]);
    expect(l.plots.get("rsi")).toEqual([{ pane: 1, scale: "right" }]);
    expect(l.plots.get("macd")).toEqual([{ pane: 1, scale: ownScale("macd") }]);
  });

  it("a moving average moved to a pane of its own owns that pane's scale", () => {
    const l = layout([{ key: "ema", natural: "price", pane: "p1", plotPanes: ["price"] }]);
    expect(l.plots.get("ema")).toEqual([{ pane: 1, scale: "right" }]);
  });
});

describe("moving an indicator (drag or the Move to menu)", () => {
  const nat = N({ ema: "price", rsi: "own", macd: "own" });

  it("onto the candles", () => {
    const next = moveUse([use("ema"), use("rsi"), use("macd")], "rsi", { to: "price" }, nat);
    expect(next.find((u) => u.scriptId === "rsi")!.pane).toBe(PRICE_PANE);
    // RSI's pane is now empty, so it closes: only MACD's pane is left.
    const items = next.map((u) => ({ key: u.scriptId, pane: u.pane, natural: nat.get(u.scriptId)! }));
    expect(paneGroups(items)).toEqual(["macd"]);
  });

  it("onto another indicator's pane: they share it, and the emptied pane closes", () => {
    const next = moveUse([use("ema"), use("rsi"), use("macd")], "macd", { to: "pane", pane: "rsi" }, nat);
    expect(next.map((u) => [u.scriptId, u.pane])).toEqual([["ema", undefined], ["rsi", undefined], ["macd", "rsi"]]);
    const items = next.map((u) => ({ key: u.scriptId, pane: u.pane, natural: nat.get(u.scriptId)! }));
    expect(paneGroups(items)).toEqual(["rsi"]);
  });

  it("joining a pane: the indicator already there keeps the visible scale", () => {
    const next = moveUse([use("ema"), use("rsi"), use("macd")], "rsi", { to: "pane", pane: "macd" }, nat);
    expect(next.map((u) => u.scriptId)).toEqual(["ema", "macd", "rsi"]);
    const l = layout(next.map((u) => ({ key: u.scriptId, pane: u.pane, natural: nat.get(u.scriptId)!, plotPanes: [nat.get(u.scriptId)!] })));
    expect(l.plots.get("macd")).toEqual([{ pane: 1, scale: "right" }]);
    expect(l.plots.get("rsi")).toEqual([{ pane: 1, scale: ownScale("rsi") }]);
  });

  it("below the last pane: a new pane, and it is the last one", () => {
    const next = moveUse([use("rsi"), use("macd", "rsi"), use("ema")], "rsi", { to: "new" }, nat);
    const items = next.map((u) => ({ key: u.scriptId, pane: u.pane, natural: nat.get(u.scriptId)! }));
    // MACD keeps the old pane (named "rsi", now MACD's alone); RSI is in a new one below it.
    expect(paneGroups(items)).toEqual(["rsi", "p1"]);
    expect(next.find((u) => u.scriptId === "rsi")!.pane).toBe("p1");
  });

  it("a new pane's name never clashes with a pane or an indicator in use", () => {
    const n2 = N({ p1: "own", a: "own", b: "price" });
    const next = moveUse([use("p1"), use("a", "p2"), use("b")], "b", { to: "new" }, n2);
    expect(next.find((u) => u.scriptId === "b")!.pane).toBe("p3");
  });

  it("panes keep their order when the first one's owner leaves it", () => {
    const n2 = N({ x: "own", z: "own", y: "own" });
    // Panes: x (x + y), z. Moving x to a new pane must not swap x's old pane and z's.
    const next = moveUse([use("x"), use("z"), use("y", "x")], "x", { to: "new" }, n2);
    const items = next.map((u) => ({ key: u.scriptId, pane: u.pane, natural: n2.get(u.scriptId)! }));
    expect(paneGroups(items)).toEqual(["x", "z", "p1"]);
  });

  it("RSI to a new pane, onto another pane and back keeps every other indicator where it was", () => {
    let uses = [use("ema"), use("rsi"), use("macd")];
    uses = moveUse(uses, "rsi", { to: "new" }, nat);
    uses = moveUse(uses, "rsi", { to: "pane", pane: "macd" }, nat);
    uses = moveUse(uses, "rsi", { to: "price" }, nat);
    expect(uses.find((u) => u.scriptId === "ema")).toEqual(use("ema"));
    expect(uses.find((u) => u.scriptId === "macd")).toEqual(use("macd"));
    expect(uses.find((u) => u.scriptId === "rsi")!.inputs).toEqual({});
  });

  it("nothing changes: the same list comes back", () => {
    const uses = [use("ema"), use("rsi")];
    expect(moveUse(uses, "ema", { to: "price" }, nat)).toBe(uses);
    expect(moveUse(uses, "rsi", { to: "pane", pane: "rsi" }, nat)).toBe(uses);
    // Already alone in the last pane: "new pane" would change nothing.
    expect(moveUse(uses, "rsi", { to: "new" }, nat)).toBe(uses);
    // Unknown indicator, not run yet, or a pane that does not exist.
    expect(moveUse(uses, "nope", { to: "price" }, nat)).toBe(uses);
    expect(moveUse([use("x")], "x", { to: "price" }, nat)).toEqual([use("x")]);
    expect(moveUse(uses, "ema", { to: "pane", pane: "gone" }, nat)).toBe(uses);
  });

  it("an indicator that has not run yet keeps its saved pane and goes after the known ones", () => {
    const next = moveUse([use("later"), use("rsi"), use("ema")], "ema", { to: "pane", pane: "rsi" }, nat);
    expect(next.map((u) => u.scriptId)).toEqual(["rsi", "ema", "later"]);
    expect(next.find((u) => u.scriptId === "later")).toEqual(use("later"));
  });

  it("inputs and visibility travel with the indicator", () => {
    const uses: IndicatorUse[] = [{ scriptId: "rsi", inputs: { length: 21 }, visible: false }];
    const [u] = moveUse(uses, "rsi", { to: "price" }, nat);
    expect(u).toEqual({ scriptId: "rsi", inputs: { length: 21 }, visible: false, pane: "price" });
  });
});
