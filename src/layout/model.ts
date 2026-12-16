// The workspace layout: which panels exist, where they are docked, stacked or
// floating. One layout for the whole app, saved in the settings file.
//
// Pure data, no flexlayout code at run time (types only), so it is tested in
// plain node. The panel library is flexlayout-react (MIT); its JSON model is
// what is saved, wrapped with a version so a future library change can drop
// an old layout instead of misreading it.

import type { IJsonModel, IJsonRect, IJsonRowNode, IJsonTabNode } from "flexlayout-react";

/** The panels. Each exists at most once; the id is the panel's name. */
export const PANELS = ["chart", "scripts", "ideas", "tape"] as const;
export type PanelId = (typeof PANELS)[number];

export const PANEL_TITLE: Record<PanelId, string> = { chart: "Chart", scripts: "Script editor", ideas: "Trade ideas", tape: "Tape" };

export const LAYOUT_VERSION = 1;
export interface SavedLayout {
  v: typeof LAYOUT_VERSION;
  model: IJsonModel;
}

/** The chart is always there: it can't be closed, dragged out or floated. */
export const CHART_TAB: IJsonTabNode = {
  type: "tab",
  id: "chart",
  name: PANEL_TITLE.chart,
  component: "chart",
  enableClose: false,
  enableDrag: false,
  enableFloat: false,
  enableRename: false,
};
export const SCRIPTS_TAB: IJsonTabNode = { type: "tab", id: "scripts", name: PANEL_TITLE.scripts, component: "scripts" };
export const IDEAS_TAB: IJsonTabNode = { type: "tab", id: "ideas", name: PANEL_TITLE.ideas, component: "ideas" };
export const TAPE_TAB: IJsonTabNode = { type: "tab", id: "tape", name: PANEL_TITLE.tape, component: "tape" };

/** Height of the open script editor, and the smallest a panel may get. */
export const SCRIPTS_HEIGHT = 280;
export const MIN_FLOAT = { width: 160, height: 100 };

/** First launch: the chart only, with the script editor as a collapsed bar at the bottom. */
export function defaultLayout(): IJsonModel {
  return {
    global: {
      tabEnableFloat: true,
      // Real OS windows come later with Tauri; floating stays inside this window.
      tabEnablePopout: false,
      tabEnableRename: false,
      tabEnableRenderOnDemand: true,
      tabSetEnableMaximize: true,
      tabSetMinWidth: 160,
      tabSetMinHeight: 100,
      borderMinSize: 120,
      borderEnableAutoHide: true,
    },
    borders: [{ type: "border", location: "bottom", size: SCRIPTS_HEIGHT, selected: -1, children: [{ ...SCRIPTS_TAB }] }],
    layout: { type: "row", id: "root", children: [{ type: "tabset", id: "main", children: [{ ...CHART_TAB }] }] },
  };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Every tab in a row/tabset tree, or null if the tree is malformed. */
function tabsInRow(row: unknown, out: Obj[]): boolean {
  if (!isObj(row) || row.type !== "row") return false;
  const kids = row.children ?? [];
  if (!Array.isArray(kids)) return false;
  for (const k of kids) {
    if (!isObj(k)) return false;
    if (k.type === "row") {
      if (!tabsInRow(k, out)) return false;
    } else if (k.type === "tabset") {
      if (!tabsIn(k.children, out)) return false;
    } else return false;
  }
  return true;
}
/** Tabs of a tabset or border; a tab group holds tabs one level down. */
function tabsIn(children: unknown, out: Obj[]): boolean {
  if (children === undefined) return true;
  if (!Array.isArray(children)) return false;
  for (const c of children) {
    if (!isObj(c)) return false;
    if (c.type === "tab") out.push(c);
    else if (c.type === "tabgroup") {
      if (!tabsIn(c.children, out)) return false;
    } else return false;
  }
  return true;
}

/**
 * Reads a saved layout from untrusted data. Never throws. Anything unknown,
 * broken, from another version, missing the chart, or with a panel twice
 * gives null: the caller then uses the default layout.
 */
export function parseLayout(raw: unknown): SavedLayout | null {
  if (!isObj(raw) || raw.v !== LAYOUT_VERSION || !isObj(raw.model)) return null;
  // A deep copy: what comes back is ours to change.
  let m: Obj;
  try {
    m = JSON.parse(JSON.stringify(raw.model)) as Obj;
  } catch {
    return null;
  }
  const main: Obj[] = [];
  if (!tabsInRow(m.layout, main)) return null;
  const all = [...main];

  if (m.borders !== undefined && !Array.isArray(m.borders)) return null;
  const borders = (m.borders as unknown[] | undefined) ?? [];
  for (const b of borders) {
    if (!isObj(b) || b.type !== "border" || !["top", "bottom", "left", "right"].includes(b.location as string)) return null;
    if (!tabsIn(b.children, all)) return null;
  }
  // Floating panels. flexlayout writes `subLayouts`; `popouts` is its older name.
  for (const key of ["subLayouts", "popouts"] as const) {
    if (m[key] === undefined) continue;
    if (!isObj(m[key])) return null;
    for (const sub of Object.values(m[key] as Obj)) {
      if (!isObj(sub) || !tabsInRow(sub.layout, all)) return null;
      if (sub.rect !== undefined && !isRect(sub.rect)) return null;
      // No real OS windows yet: anything saved as a window comes back floating.
      if (sub.type === "window") sub.type = "float";
    }
  }

  // Known panels only, each once, the chart in the main area.
  const seen = new Set<string>();
  for (const t of all) {
    const id = t.id as string;
    if (!PANELS.includes(t.component as PanelId) || id !== t.component || seen.has(id)) return null;
    seen.add(id);
  }
  const chart = main.find((t) => t.id === "chart");
  if (!chart) return null;
  // The chart's rules are not the file's to change.
  Object.assign(chart, CHART_TAB);

  // The script editor's home is the bottom bar; make sure there is one to go back to.
  if (!borders.some((b) => (b as Obj).location === "bottom")) {
    borders.push({ type: "border", location: "bottom", size: SCRIPTS_HEIGHT, selected: -1, children: [] });
    m.borders = borders;
  }
  return { v: LAYOUT_VERSION, model: m as unknown as IJsonModel };
}

const isRect = (r: unknown): r is IJsonRect =>
  isObj(r) && finite(r.x) && finite(r.y) && finite(r.width) && finite(r.height);

/**
 * Keeps a floating panel fully inside the window (or as much as fits):
 * never smaller than MIN_FLOAT, never bigger than the view, never off an edge.
 */
export function clampRect(r: IJsonRect, view: { width: number; height: number }): IJsonRect {
  const width = Math.round(Math.min(Math.max(r.width, MIN_FLOAT.width), Math.max(view.width, MIN_FLOAT.width)));
  const height = Math.round(Math.min(Math.max(r.height, MIN_FLOAT.height), Math.max(view.height, MIN_FLOAT.height)));
  const x = Math.round(Math.min(Math.max(r.x, 0), Math.max(view.width - width, 0)));
  const y = Math.round(Math.min(Math.max(r.y, 0), Math.max(view.height - height, 0)));
  return { x, y, width, height };
}

/** Floating panels whose rectangle must move to stay on screen: id → new rectangle. */
export function offscreenFloats(model: IJsonModel, view: { width: number; height: number }): Record<string, IJsonRect> {
  const moves: Record<string, IJsonRect> = {};
  if (view.width <= 0 || view.height <= 0) return moves;
  const subs = { ...(model.popouts ?? {}), ...(model.subLayouts ?? {}) };
  for (const [id, sub] of Object.entries(subs)) {
    if (sub.type === "tab" || !sub.rect) continue;
    const c = clampRect(sub.rect, view);
    const r = sub.rect;
    if (c.x !== r.x || c.y !== r.y || c.width !== r.width || c.height !== r.height) moves[id] = c;
  }
  return moves;
}

/** A copy of the model with every floating panel brought on screen (used before the first render). */
export function clampFloats(model: IJsonModel, view: { width: number; height: number }): IJsonModel {
  const moves = offscreenFloats(model, view);
  if (!Object.keys(moves).length) return model;
  const copy = JSON.parse(JSON.stringify(model)) as IJsonModel;
  for (const key of ["subLayouts", "popouts"] as const) {
    const subs = copy[key];
    if (!subs) continue;
    for (const id of Object.keys(subs)) if (moves[id]) subs[id].rect = moves[id];
  }
  return copy;
}

/** Which tab rows a model holds, for tests and checks: panel id → where it lives. */
export function panelPlaces(model: IJsonModel): Partial<Record<PanelId, "main" | "bottom" | "top" | "left" | "right" | "float">> {
  const out: Partial<Record<PanelId, "main" | "bottom" | "top" | "left" | "right" | "float">> = {};
  const put = (tabs: Obj[], where: "main" | "bottom" | "top" | "left" | "right" | "float") => {
    for (const t of tabs) out[t.id as PanelId] = where;
  };
  const main: Obj[] = [];
  tabsInRow(model.layout as IJsonRowNode, main);
  put(main, "main");
  for (const b of model.borders ?? []) {
    const tabs: Obj[] = [];
    tabsIn(b.children, tabs);
    put(tabs, b.location);
  }
  for (const sub of Object.values({ ...(model.popouts ?? {}), ...(model.subLayouts ?? {}) })) {
    const tabs: Obj[] = [];
    tabsInRow(sub.layout, tabs);
    put(tabs, "float");
  }
  return out;
}
