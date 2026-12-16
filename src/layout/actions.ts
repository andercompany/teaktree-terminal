// What the app asks of the panel layout: open, toggle, close a panel, and keep
// floating panels on screen. Each works whatever the user did to the layout
// (panel moved, stacked, floated or closed).

import { Actions, BorderNode, DockLocation, Model, Rect, TabSetNode, type IJsonModel, type IJsonTabNode } from "flexlayout-react";
import { clampFloats, defaultLayout, IDEAS_TAB, offscreenFloats, parseLayout, SCRIPTS_TAB, TAPE_TAB, LAYOUT_VERSION, type SavedLayout } from "./model";

/** A model from the saved settings, or the default one. Floating panels are brought on screen. */
export function modelFrom(saved: unknown, view: { width: number; height: number }): Model {
  const parsed = parseLayout(saved);
  if (parsed) {
    try {
      return Model.fromJson(clampFloats(parsed.model, view));
    } catch {
      // A layout flexlayout itself refuses: the default.
    }
  }
  return Model.fromJson(defaultLayout());
}

export const saveLayout = (model: Model): SavedLayout => ({ v: LAYOUT_VERSION, model: model.toJson() as IJsonModel });

function bottomBorder(model: Model): BorderNode | undefined {
  let found: BorderNode | undefined;
  model.visitNodes((n) => {
    if (!found && n instanceof BorderNode && n.getLocation().getName() === "bottom") found = n;
  });
  return found;
}

/** Is the panel showing right now (its bar open, or the front tab of its group)? */
export function isShowing(model: Model, id: string): boolean {
  const node = model.getNodeById(id);
  if (!node) return false;
  const parent = node.getParent();
  if (parent instanceof BorderNode) return parent.getSelectedNode() === node;
  if (parent instanceof TabSetNode) return parent.getSelectedNode() === node;
  return true;
}

/** Brings a panel to the front; a panel in a collapsed bar slides open. */
export function showPanel(model: Model, id: string) {
  if (!isShowing(model, id)) model.doAction(Actions.selectTab(id));
}

/** E: the script editor. In the bottom bar it opens or collapses; anywhere else it comes to the front; if closed it comes back in the bar, open. */
export function toggleScripts(model: Model) {
  const node = model.getNodeById(SCRIPTS_TAB.id!);
  if (!node) {
    const border = bottomBorder(model);
    if (border) model.doAction(Actions.addNode({ ...SCRIPTS_TAB }, border.getId(), DockLocation.CENTER, -1, true));
    else model.doAction(Actions.addNode({ ...SCRIPTS_TAB }, chartTabset(model), DockLocation.BOTTOM, -1, true));
    showPanel(model, SCRIPTS_TAB.id!);
    return;
  }
  // selectTab on the open tab of a bar collapses the bar; on a hidden tab it shows it.
  if (node.getParent() instanceof BorderNode || !isShowing(model, node.getId())) model.doAction(Actions.selectTab(node.getId()));
}

/** Hides the script editor: collapses its bar, or closes the panel if it was moved out of the bar. */
export function hideScripts(model: Model) {
  const node = model.getNodeById(SCRIPTS_TAB.id!);
  if (!node) return;
  if (node.getParent() instanceof BorderNode) {
    if (isShowing(model, node.getId())) model.doAction(Actions.selectTab(node.getId()));
  } else model.doAction(Actions.deleteTab(node.getId()));
}

const chartTabset = (model: Model) => model.getNodeById("chart")!.getParent()!.getId();

/** Share of the width a new ideas or tape panel takes next to the chart. */
const IDEAS_SHARE = 0.27;
const TAPE_SHARE = 0.22;

/** Opens a closed panel right of the chart, taking `share` of the row's width. */
function openRightOfChart(model: Model, tab: IJsonTabNode, share: number) {
  model.doAction(Actions.addNode({ ...tab }, chartTabset(model), DockLocation.RIGHT, -1, true));
  // flexlayout splits 50/50; the side panels need far less than the chart.
  const set = model.getNodeById(tab.id!)?.getParent();
  const row = set?.getParent();
  if (!set || !row) return;
  const kids = row.getChildren();
  const total = kids.reduce((s, k) => s + ((k as TabSetNode).getWeight?.() ?? 0), 0) || kids.length;
  const others = kids.filter((k) => k !== set).reduce((s, k) => s + ((k as TabSetNode).getWeight?.() ?? 0), 0) || 1;
  const weights = kids.map((k) => (k === set ? total * share : (((k as TabSetNode).getWeight?.() ?? 0) / others) * total * (1 - share)));
  model.doAction(Actions.adjustWeights(row.getId(), weights));
}

/** The trade ideas list: brought to the front, or opened as a panel right of the chart. */
export function openIdeas(model: Model) {
  if (model.getNodeById(IDEAS_TAB.id!)) return showPanel(model, IDEAS_TAB.id!);
  openRightOfChart(model, IDEAS_TAB, IDEAS_SHARE);
}

/** Shift+T: the trade tape. Opens right of the chart; closes when showing; a hidden tab comes to the front; in a bar it opens or collapses. */
export function toggleTape(model: Model) {
  const id = TAPE_TAB.id!;
  const node = model.getNodeById(id);
  if (!node) openRightOfChart(model, TAPE_TAB, TAPE_SHARE);
  else if (node.getParent() instanceof BorderNode) model.doAction(Actions.selectTab(id));
  else if (isShowing(model, id)) closePanel(model, id);
  else showPanel(model, id);
}

export function closePanel(model: Model, id: string) {
  if (id !== "chart" && model.getNodeById(id)) model.doAction(Actions.deleteTab(id));
}

/** Moves every floating panel that sticks out of the view back inside it. */
export function keepFloatsOnScreen(model: Model, view: { width: number; height: number }) {
  const moves = offscreenFloats(model.toJson() as IJsonModel, view);
  for (const [id, r] of Object.entries(moves)) model.doAction(Actions.moveFloat(id, new Rect(r.x, r.y, r.width, r.height)));
}
