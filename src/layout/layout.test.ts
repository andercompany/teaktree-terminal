import { describe, expect, it } from "vitest";
import { Actions, DockLocation, Model, type IJsonModel } from "flexlayout-react";
import { clampFloats, clampRect, defaultLayout, LAYOUT_VERSION, offscreenFloats, panelPlaces, parseLayout } from "./model";
import { closePanel, hideScripts, isShowing, keepFloatsOnScreen, modelFrom, openIdeas, saveLayout, toggleScripts, toggleTape } from "./actions";

const VIEW = { width: 1322, height: 658 }; // 1366x768 minus the fixed bars
const saved = (model: IJsonModel) => ({ v: LAYOUT_VERSION, model });

describe("default layout", () => {
  it("is the chart only, with the script editor collapsed in the bottom bar", () => {
    const d = defaultLayout();
    expect(panelPlaces(d)).toEqual({ chart: "main", scripts: "bottom" });
    expect(d.borders![0].selected).toBe(-1);
  });
  it("survives its own parser unchanged", () => {
    expect(parseLayout(saved(defaultLayout()))?.model).toEqual(defaultLayout());
  });
  it("loads into flexlayout", () => {
    const m = Model.fromJson(defaultLayout());
    expect(m.getNodeById("chart")).toBeTruthy();
    expect(isShowing(m, "scripts")).toBe(false);
  });
});

describe("parseLayout falls back on anything odd", () => {
  const bad: [string, unknown][] = [
    ["nothing", undefined],
    ["null", null],
    ["a string", "layout"],
    ["an array", []],
    ["another version", { v: 2, model: defaultLayout() }],
    ["no version", { model: defaultLayout() }],
    ["no model", { v: 1 }],
    ["no layout", { v: 1, model: { borders: [] } }],
    ["layout not a row", { v: 1, model: { layout: { type: "tabset", children: [] } } }],
    ["children not a list", { v: 1, model: { layout: { type: "row", children: {} } } }],
    ["unknown node type", { v: 1, model: { layout: { type: "row", children: [{ type: "weird" }] } } }],
    ["no chart", { v: 1, model: { layout: { type: "row", children: [{ type: "tabset", children: [{ type: "tab", id: "ideas", component: "ideas" }] }] } } }],
  ];
  it.each(bad)("%s → null", (_, raw) => expect(parseLayout(raw)).toBeNull());

  const withTabs = (tabs: object[], extra: object = {}) => ({
    v: 1,
    model: { layout: { type: "row", children: [{ type: "tabset", children: tabs }] }, ...extra },
  });
  const chart = { type: "tab", id: "chart", component: "chart" };

  it("refuses an unknown panel", () => {
    expect(parseLayout(withTabs([chart, { type: "tab", id: "x", component: "x" }]))).toBeNull();
  });
  it("refuses a panel twice", () => {
    expect(parseLayout(withTabs([chart, { type: "tab", id: "chart", component: "chart" }]))).toBeNull();
  });
  it("refuses an id that is not the panel's name", () => {
    expect(parseLayout(withTabs([chart, { type: "tab", id: "ideas", component: "scripts" }]))).toBeNull();
  });
  it("refuses the chart outside the main area", () => {
    const m = withTabs([{ type: "tab", id: "ideas", component: "ideas" }], {
      borders: [{ type: "border", location: "bottom", children: [chart] }],
    });
    expect(parseLayout(m)).toBeNull();
  });
  it("refuses a broken floating panel", () => {
    expect(parseLayout(withTabs([chart], { subLayouts: { f: { layout: "x" } } }))).toBeNull();
    expect(parseLayout(withTabs([chart], { subLayouts: { f: { layout: { type: "row" }, rect: { x: "1" } } } }))).toBeNull();
  });
  it("puts the chart's rules back even if the file changed them", () => {
    const p = parseLayout(withTabs([{ ...chart, enableClose: true, enableFloat: true, name: "Mine" }]))!;
    const tab = (p.model.layout.children![0] as { children: Record<string, unknown>[] }).children[0];
    expect(tab).toMatchObject({ enableClose: false, enableFloat: false, enableDrag: false, name: "Chart" });
  });
  it("adds a bottom bar when the file has none, so E has somewhere to go", () => {
    const p = parseLayout(withTabs([chart]))!;
    expect(p.model.borders).toEqual([expect.objectContaining({ location: "bottom" })]);
  });
  it("turns a saved OS window into a floating panel", () => {
    const p = parseLayout(
      withTabs([chart], {
        subLayouts: { f: { type: "window", rect: { x: 1, y: 2, width: 300, height: 200 }, layout: { type: "row", children: [] } } },
      }),
    )!;
    expect(p.model.subLayouts!.f.type).toBe("float");
  });
  it("does not change what it was given", () => {
    const raw = withTabs([{ ...chart, enableClose: true }]);
    const before = JSON.stringify(raw);
    parseLayout(raw);
    expect(JSON.stringify(raw)).toBe(before);
  });
});

describe("floating panels stay on screen", () => {
  it("leaves a panel that fits alone", () => {
    expect(clampRect({ x: 100, y: 50, width: 300, height: 200 }, VIEW)).toEqual({ x: 100, y: 50, width: 300, height: 200 });
  });
  it("pulls a panel back from every edge", () => {
    expect(clampRect({ x: -500, y: -40, width: 300, height: 200 }, VIEW)).toEqual({ x: 0, y: 0, width: 300, height: 200 });
    expect(clampRect({ x: 5000, y: 4000, width: 300, height: 200 }, VIEW)).toEqual({ x: 1022, y: 458, width: 300, height: 200 });
  });
  it("shrinks a panel bigger than the window", () => {
    expect(clampRect({ x: 0, y: 0, width: 3000, height: 2000 }, VIEW)).toEqual({ x: 0, y: 0, width: 1322, height: 658 });
  });
  it("keeps a panel big enough to grab", () => {
    expect(clampRect({ x: 10, y: 10, width: 2, height: 0 }, VIEW)).toMatchObject({ width: 160, height: 100 });
  });
  it("survives broken-but-numeric sizes from a tiny window", () => {
    const r = clampRect({ x: 10, y: 10, width: 300, height: 200 }, { width: 50, height: 40 });
    expect(r).toEqual({ x: 0, y: 0, width: 160, height: 100 });
  });
  it("lists only the panels that must move, and clampFloats moves them", () => {
    const m: IJsonModel = {
      ...defaultLayout(),
      subLayouts: {
        ok: { type: "float", rect: { x: 10, y: 10, width: 300, height: 200 }, layout: { type: "row", children: [] } },
        lost: { type: "float", rect: { x: 4000, y: -300, width: 300, height: 200 }, layout: { type: "row", children: [] } },
      },
    };
    expect(Object.keys(offscreenFloats(m, VIEW))).toEqual(["lost"]);
    const c = clampFloats(m, VIEW);
    expect(c.subLayouts!.lost.rect).toEqual({ x: 1022, y: 0, width: 300, height: 200 });
    expect(c.subLayouts!.ok.rect).toEqual({ x: 10, y: 10, width: 300, height: 200 });
    expect(m.subLayouts!.lost.rect!.x).toBe(4000); // the input is untouched
  });
  it("does nothing before the window has a size", () => {
    expect(offscreenFloats({ ...defaultLayout(), subLayouts: { a: { rect: { x: -9, y: 0, width: 1, height: 1 }, layout: { type: "row" } } } }, { width: 0, height: 0 })).toEqual({});
  });
});

describe("panel actions on the real flexlayout model", () => {
  it("E opens the collapsed bar, E again collapses it", () => {
    const m = Model.fromJson(defaultLayout());
    toggleScripts(m);
    expect(isShowing(m, "scripts")).toBe(true);
    toggleScripts(m);
    expect(isShowing(m, "scripts")).toBe(false);
  });
  it("E brings back a closed script editor, open, in the bottom bar", () => {
    const m = Model.fromJson(defaultLayout());
    closePanel(m, "scripts");
    expect(m.getNodeById("scripts")).toBeUndefined();
    toggleScripts(m);
    expect(isShowing(m, "scripts")).toBe(true);
    expect(panelPlaces(m.toJson()).scripts).toBe("bottom");
  });
  it("hiding the editor collapses its bar", () => {
    const m = Model.fromJson(defaultLayout());
    toggleScripts(m);
    hideScripts(m);
    expect(isShowing(m, "scripts")).toBe(false);
    expect(m.getNodeById("scripts")).toBeTruthy();
  });
  it("ideas open right of the chart, narrower than it, and once only", () => {
    const m = Model.fromJson(defaultLayout());
    openIdeas(m);
    openIdeas(m);
    const json = m.toJson();
    expect(panelPlaces(json)).toEqual({ chart: "main", ideas: "main", scripts: "bottom" });
    const sets = json.layout.children as { weight: number; children: { id: string }[] }[];
    expect(sets.map((s) => s.children[0].id)).toEqual(["chart", "ideas"]);
    expect(sets[1].weight / (sets[0].weight + sets[1].weight)).toBeCloseTo(0.27, 2);
  });
  it("the chart can't be closed", () => {
    const m = Model.fromJson(defaultLayout());
    closePanel(m, "chart");
    expect(m.getNodeById("chart")).toBeTruthy();
  });
  it("a layout saves and loads back the same", () => {
    const m = Model.fromJson(defaultLayout());
    openIdeas(m);
    toggleScripts(m);
    const back = modelFrom(JSON.parse(JSON.stringify(saveLayout(m))), VIEW);
    expect(back.toJson()).toEqual(m.toJson());
  });
  it("a broken saved layout gives the default", () => {
    expect(modelFrom({ v: 1, model: { layout: { type: "row", children: [] } } }, VIEW).toJson()).toEqual(Model.fromJson(defaultLayout()).toJson());
    expect(modelFrom("garbage", VIEW).toJson()).toEqual(Model.fromJson(defaultLayout()).toJson());
  });
  it("a floating ideas panel saved off screen comes back on screen", () => {
    const m = Model.fromJson(defaultLayout());
    openIdeas(m);
    m.doAction(Actions.popoutTab("ideas", "float"));
    const json = saveLayout(m);
    const subs = json.model.subLayouts ?? json.model.popouts ?? {};
    const id = Object.keys(subs)[0];
    expect(id).toBeTruthy();
    subs[id].rect = { x: 9000, y: 9000, width: 300, height: 200 };
    const back = modelFrom(json, VIEW).toJson();
    const rect = (back.subLayouts ?? back.popouts)![id].rect!;
    expect(rect.x + rect.width).toBeLessThanOrEqual(VIEW.width);
    expect(rect.y + rect.height).toBeLessThanOrEqual(VIEW.height);
    expect(panelPlaces(back).ideas).toBe("float");
  });
  it("keepFloatsOnScreen moves a float back after the window shrinks", () => {
    const m = Model.fromJson(defaultLayout());
    openIdeas(m);
    m.doAction(Actions.popoutTab("ideas", "float"));
    const id = Object.keys(m.toJson().subLayouts ?? m.toJson().popouts ?? {})[0];
    keepFloatsOnScreen(m, { width: 200, height: 150 });
    const r = (m.toJson().subLayouts ?? m.toJson().popouts)![id].rect!;
    expect(r.x + r.width).toBeLessThanOrEqual(200);
    expect(r.y + r.height).toBeLessThanOrEqual(150);
  });
});

describe("the trade tape panel", () => {
  const ids = (m: Model) => (m.toJson().layout.children as { weight: number; children: { id: string }[] }[]).map((s) => s.children[0].id);

  it("Shift+T opens it right of the chart, narrower; again closes it; again brings it back", () => {
    const m = Model.fromJson(defaultLayout());
    toggleTape(m);
    expect(isShowing(m, "tape")).toBe(true);
    expect(ids(m)).toEqual(["chart", "tape"]);
    const sets = m.toJson().layout.children as { weight: number }[];
    expect(sets[1].weight / (sets[0].weight + sets[1].weight)).toBeCloseTo(0.22, 2);
    toggleTape(m);
    expect(m.getNodeById("tape")).toBeUndefined();
    toggleTape(m);
    expect(isShowing(m, "tape")).toBe(true);
  });

  it("stacked behind the ideas list, Shift+T brings it to the front instead of closing it", () => {
    const m = Model.fromJson(defaultLayout());
    toggleTape(m);
    openIdeas(m);
    m.doAction(Actions.moveNode("ideas", m.getNodeById("tape")!.getParent()!.getId(), DockLocation.CENTER, -1, true));
    expect(isShowing(m, "tape")).toBe(false);
    toggleTape(m);
    expect(isShowing(m, "tape")).toBe(true);
    expect(m.getNodeById("tape")).toBeTruthy();
  });

  it("moved into the bottom bar, Shift+T opens and collapses the bar", () => {
    const m = Model.fromJson(defaultLayout());
    toggleTape(m);
    const bar = m.getNodeById("scripts")!.getParent()!.getId();
    m.doAction(Actions.moveNode("tape", bar, DockLocation.CENTER, -1, false));
    expect(panelPlaces(m.toJson()).tape).toBe("bottom");
    toggleTape(m);
    expect(isShowing(m, "tape")).toBe(true);
    toggleTape(m);
    expect(isShowing(m, "tape")).toBe(false);
    expect(m.getNodeById("tape")).toBeTruthy();
  });

  it("a layout with the tape saves and loads back with it", () => {
    const m = Model.fromJson(defaultLayout());
    toggleTape(m);
    const back = modelFrom(JSON.parse(JSON.stringify(saveLayout(m))), VIEW);
    expect(back.toJson()).toEqual(m.toJson());
    expect(panelPlaces(back.toJson()).tape).toBe("main");
  });

  it("a layout saved before the tape existed still loads as it was", () => {
    const old = { v: 1, model: { ...defaultLayout(), layout: { type: "row", id: "root", children: [
      { type: "tabset", id: "main", weight: 70, children: [{ type: "tab", id: "chart", component: "chart" }] },
      { type: "tabset", id: "side", weight: 30, children: [{ type: "tab", id: "ideas", component: "ideas" }] },
    ] } } };
    const m = modelFrom(old, VIEW);
    expect(panelPlaces(m.toJson())).toEqual({ chart: "main", ideas: "main", scripts: "bottom" });
  });
});
