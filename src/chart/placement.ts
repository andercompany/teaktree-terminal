// Which pane each indicator lives in, and which price scale each of its
// lines uses. Pure: the IndicatorLayer applies the answer to the chart, and
// moveUse() is what a legend drag or the "Move to" menu saves.
//
// Rules (agreed for phase 5):
// - IndicatorUse.pane missing (files saved before phase 5): the script decides,
//   exactly as before: its price plots on the candles, the rest in a pane of
//   its own. That pane's name is the indicator's key.
// - "price": every plot on the candles.
// - any other name: a pane below the candles, shared by everyone with that name.
// - Panes below the candles are ordered by the first indicator in the list
//   that lives in each one. A pane nobody lives in does not exist (it closes).
// - Every indicator keeps its own price scale: RSI (0–100) never squashes the
//   price (60 000). Price plots on the candles share the price scale, as
//   before; in a pane below, the first indicator owns the visible scale on
//   the right and the others get their own hidden one.

import type { IndicatorUse } from "../indicators/contract";

export const PRICE_PANE = "price";

/** What the script asks for: "own" if any plot wants a pane of its own. */
export type Natural = "price" | "own";

export interface PlacedItem {
  key: string;
  /** IndicatorUse.pane: missing = the script decides. */
  pane?: string;
  natural: Natural;
}

/** The pane an indicator lives in (its legend row goes there). */
export function groupOf(item: PlacedItem): string {
  if (item.pane !== undefined) return item.pane;
  return item.natural === "own" ? item.key : PRICE_PANE;
}

/** The panes below the candles, top to bottom: pane i+1 is groups[i]. */
export function paneGroups(items: readonly PlacedItem[]): string[] {
  const out: string[] = [];
  for (const it of items) {
    const g = groupOf(it);
    if (g !== PRICE_PANE && !out.includes(g)) out.push(g);
  }
  return out;
}

/** 0 = the candles' pane. -1 if no indicator lives in that pane. */
export function paneIndex(groups: readonly string[], group: string): number {
  if (group === PRICE_PANE) return 0;
  const i = groups.indexOf(group);
  return i < 0 ? -1 : i + 1;
}

/** A hidden price scale for one indicator; ids must not be "left" or "right". */
export const ownScale = (key: string) => `tt-${key}`;

export interface PlotTarget {
  pane: number;
  /** "right" = the pane's visible scale; anything else = a hidden scale of the indicator's own. */
  scale: string;
}

/**
 * Where one plot goes. `plotPane` is what the script asked for that plot.
 * `owner` = the first indicator living in that pane (it gets the scale on the right).
 */
export function plotTarget(item: PlacedItem, plotPane: Natural, groups: readonly string[], owner: (group: string) => string | undefined): PlotTarget {
  // Old behaviour, kept exactly: with no pane saved, price plots stay on the candles.
  const group = item.pane === undefined && plotPane === "price" ? PRICE_PANE : groupOf(item);
  const pane = paneIndex(groups, group);
  if (pane === 0) return { pane, scale: plotPane === "price" ? "right" : ownScale(item.key) };
  return { pane, scale: owner(group) === item.key ? "right" : ownScale(item.key) };
}

export interface Layout {
  groups: string[];
  /** key → one target per plot, same order as `plotPanes`. */
  plots: Map<string, PlotTarget[]>;
  /** key → the pane its legend row sits in. */
  row: Map<string, number>;
}

export function layout(items: readonly (PlacedItem & { plotPanes: readonly Natural[] })[]): Layout {
  const groups = paneGroups(items);
  const owners = new Map<string, string>();
  for (const it of items) {
    const g = groupOf(it);
    if (!owners.has(g)) owners.set(g, it.key);
  }
  const plots = new Map<string, PlotTarget[]>();
  const row = new Map<string, number>();
  for (const it of items) {
    plots.set(it.key, it.plotPanes.map((p) => plotTarget(it, p, groups, (g) => owners.get(g))));
    row.set(it.key, paneIndex(groups, groupOf(it)));
  }
  return { groups, plots, row };
}

/** Where a dragged indicator is dropped: the candles, an existing pane (by name), or a new pane at the bottom. */
export type MoveTarget = { to: "price" } | { to: "pane"; pane: string } | { to: "new" };

/**
 * The indicator list after moving `key` to `target`. `naturals` says what
 * each script asks for (known once it has run); indicators not yet run keep
 * their place. The list is re-ordered so pane order stays as it was and a
 * new pane is the last one. Returns the same list if nothing changes.
 */
export function moveUse(
  uses: readonly IndicatorUse[],
  key: string,
  target: MoveTarget,
  naturals: ReadonlyMap<string, Natural>,
): IndicatorUse[] {
  const i = uses.findIndex((u) => u.scriptId === key);
  const natural = naturals.get(key);
  if (i < 0 || !natural) return uses as IndicatorUse[];
  const known = (list: readonly IndicatorUse[]) =>
    list.flatMap((u) => {
      const n = naturals.get(u.scriptId);
      return n ? [{ key: u.scriptId, pane: u.pane, natural: n }] : [];
    });
  const before = known(uses);
  const groups = paneGroups(before);
  const from = groupOf({ key, pane: uses[i].pane, natural });

  let pane: string;
  if (target.to === "price") pane = PRICE_PANE;
  else if (target.to === "pane") pane = target.pane;
  else {
    const alone = before.filter((it) => groupOf(it) === from).length === 1;
    if (from !== PRICE_PANE && alone && groups[groups.length - 1] === from) return uses as IndicatorUse[];
    // A fresh name: not any pane in use, and not any indicator's key (a key is the name of its default pane).
    const taken = new Set<string>([PRICE_PANE, ...groups, ...uses.map((u) => u.scriptId), ...uses.flatMap((u) => (u.pane ? [u.pane] : []))]);
    let n = 1;
    while (taken.has(`p${n}`)) n++;
    pane = `p${n}`;
  }
  if (target.to !== "new" && pane === from) return uses as IndicatorUse[];
  if (pane !== PRICE_PANE && target.to === "pane" && !groups.includes(pane)) return uses as IndicatorUse[];

  const next = uses.map((u, j) => (j === i ? { ...u, pane } : u));
  // Keep the panes in the order they were; the new one goes last.
  const rank = new Map<string, number>([[PRICE_PANE, -1], ...groups.map((g, r) => [g, r] as const)]);
  if (!rank.has(pane)) rank.set(pane, groups.length);
  const rankOf = (u: IndicatorUse) => {
    const n = naturals.get(u.scriptId);
    // Not run yet: its pane is known only if one is saved; otherwise it goes after everything we know.
    const g = n ? groupOf({ key: u.scriptId, pane: u.pane, natural: n }) : u.pane;
    return (g !== undefined ? rank.get(g) : undefined) ?? groups.length + 1;
  };
  // The moved one joins at the end of its new pane, so the pane's first indicator keeps the visible scale.
  const moved = (j: number) => (j === i ? 1 : 0);
  return next
    .map((u, j) => ({ u, j, r: rankOf(u) }))
    .sort((a, b) => a.r - b.r || moved(a.j) - moved(b.j) || a.j - b.j)
    .map((x) => x.u);
}
