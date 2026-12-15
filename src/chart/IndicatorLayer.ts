// Draws indicator results on the chart: plots as line or histogram series
// (on the price pane or in a pane below), markers on the main series. One
// entry per indicator on the chart, keyed by the caller (normally the script
// id). The rules for turning results into chart data live in indicatorData.ts,
// the rules for which pane and price scale each plot uses in placement.ts;
// this file only owns the chart objects, and makes sure every series and pane
// it adds is removed again.
//
// Moving a plot to another pane uses lightweight-charts' own moveToPane: in
// the phase 5 experiment (20 moves, 2000 candles) it kept the data identical,
// took a median 0.1–0.2 ms against 0.5–0.6 ms for remove + re-add, and keeps
// the same series object (no rebuild of options, data or z-order).

import {
  createSeriesMarkers,
  HistogramSeries,
  LineSeries,
  LineStyle,
  type IChartApi,
  type IPaneApi,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type SeriesType,
  type Time,
} from "lightweight-charts";
import type { Candle } from "../data/source";
import type { IndicatorMeta, Plot, PlotStyle, RunResult } from "../indicators/contract";
import { drawingPalette, THEMES, type Theme } from "../theme";
import {
  autoPrecision,
  OWN_PANE_STRETCH,
  plotColor,
  plotWidth,
  plotsSignature,
  toChartMarkers,
  toSeriesData,
  updatePlan,
  type ChartMarker,
  type Palette,
  type SeriesPoint,
} from "./indicatorData";
import { groupOf, layout, type Layout, type Natural } from "./placement";

export type IndicatorResult = Extract<RunResult, { ok: true }>;

type PlotSeries = ISeriesApi<"Line"> | ISeriesApi<"Histogram">;

interface Entry {
  result: IndicatorResult;
  times: number[];
  visible: boolean;
  sig: string;
  series: { plot: Plot; api: PlotSeries }[];
  /** "own" if any plot asked for a pane of its own (decides where it goes when no pane is saved). */
  natural: Natural;
  /** Decimals for plots that asked for their own pane; price plots use the pair's. */
  precision: number;
}

/** One indicator as the legend shows it. */
export interface LegendEntry {
  key: string;
  meta: IndicatorMeta;
  visible: boolean;
  /** The pane the row sits in (0 = the candles; a hidden pane's rows go to 0). */
  row: number;
  /** The name of the pane it lives in (placement.ts), for "Move to". */
  group: string;
  times: readonly number[];
  plots: { id: string; title: string; kind: Plot["kind"]; color: string; values: readonly (number | null)[]; precision: number }[];
}

// lightweight-charts types its data with branded time types; ours are plain unix seconds.
const asData = (points: SeriesPoint[]) => points as Parameters<PlotSeries["setData"]>[0];
const asPoint = (point: SeriesPoint) => point as Parameters<PlotSeries["update"]>[0];
const asMarkers = (markers: ChartMarker[]) => markers as SeriesMarker<Time>[];

const markerKey = (m: ChartMarker | undefined) => (m ? `${m.time}|${m.position}|${m.shape}|${m.color}|${m.text ?? ""}` : "");

export class IndicatorLayer {
  private entries = new Map<string, Entry>();
  private palette: Palette;
  private markerPlugin: ISeriesMarkersPluginApi<Time>;
  /** Count + newest marker of what is painted, to skip repainting markers on a live tick that changed none. */
  private paintedMarkers = { count: 0, last: "" };
  private times: number[] = [];
  /** Saved pane per indicator, in list order (Chart passes it from IndicatorUse.pane). */
  private placement: { key: string; pane?: string }[] = [];
  private current: Layout = { groups: [], plots: new Map(), row: new Map() };
  /** Panes this layer already sized, so a pane the trader resized keeps its height. */
  private sized = new WeakSet<IPaneApi<Time>>();
  private listeners = new Set<() => void>();
  /** The trader's line looks per indicator, by plot id (IndicatorUse.styles). */
  private styles = new Map<string, Record<string, PlotStyle>>();

  constructor(
    private chart: IChartApi,
    private main: ISeriesApi<SeriesType>,
    theme: Theme,
  ) {
    this.palette = drawingPalette(THEMES[theme]);
    this.markerPlugin = createSeriesMarkers(main, []);
  }

  /** The keys of every indicator on the chart, visible or not. */
  keys(): string[] {
    return [...this.entries.keys()];
  }

  /**
   * Adds the indicator, or updates it if it is already on the chart.
   * Pass the full candle list the result was computed from, every time:
   * the layer works out on its own whether that is a live tick (update the
   * newest point), a new candle (append one) or new history (redraw all).
   * `visible` (optional) shows or hides it in the same step.
   */
  set(key: string, result: IndicatorResult, candles: readonly Candle[], visible?: boolean) {
    const times = candles.map((c) => c.time);
    const sig = plotsSignature(result.plots);
    const old = this.entries.get(key);
    if (old && old.sig !== sig) this.remove(key);
    const entry = this.entries.get(key);
    if (entry) this.update(key, entry, result, times);
    else this.add(key, result, times, sig, old?.visible ?? true);
    const plan = entry ? updatePlan(entry.times, times) : "full";
    this.times = times;
    if (!entry) this.relayout();
    if (visible !== undefined && visible !== this.entries.get(key)!.visible) this.setVisible(key, visible);
    else this.paintMarkers(plan);
    this.changed();
  }

  /**
   * Where each indicator goes, in list order: IndicatorUse.pane (missing =
   * the script decides). Call it whenever the list changes; indicators not
   * on the chart yet are placed when their first result arrives.
   */
  setPlacement(list: readonly { key: string; pane?: string }[]) {
    const next = list.map(({ key, pane }) => (pane === undefined ? { key } : { key, pane }));
    if (JSON.stringify(next) === JSON.stringify(this.placement)) return;
    this.placement = next;
    this.relayout();
    this.changed();
  }

  /**
   * The trader's line looks (IndicatorUse.styles), for every indicator in the
   * list; one not listed keeps the script's look. Repaints only what changed.
   */
  setStyles(list: readonly { key: string; styles?: Record<string, PlotStyle> }[]) {
    const next = new Map(list.filter((i) => i.styles).map((i) => [i.key, i.styles!]));
    let changed = false;
    for (const [key, e] of this.entries) {
      if (JSON.stringify(next.get(key)) === JSON.stringify(this.styles.get(key))) continue;
      changed = true;
      for (const s of e.series) s.api.applyOptions(this.look(s.plot, next.get(key)?.[s.plot.id]));
    }
    this.styles = next;
    if (changed) this.changed();
  }

  /** Colour, width and dash for one plot: the trader's look over the script's. */
  private look(plot: Plot, style: PlotStyle | undefined) {
    const color = plotColor(plot, this.palette, style);
    if (plot.kind !== "line") return { color };
    return { color, lineWidth: plotWidth(style), lineStyle: style?.dashed ? LineStyle.Dashed : LineStyle.Solid };
  }

  private styleOf(key: string, plot: Plot) {
    return this.styles.get(key)?.[plot.id];
  }

  /** What each script on the chart asks for, for placement.moveUse. */
  naturals(): Map<string, Natural> {
    return new Map([...this.entries].map(([k, e]) => [k, e.natural]));
  }

  /** The panes below the candles, top to bottom, by name (placement.ts). */
  groups(): readonly string[] {
    return this.current.groups;
  }

  /** Every indicator on the chart, in list order, for the legend. */
  legend(): LegendEntry[] {
    const priceFormat = this.main.options().priceFormat;
    const pricePrecision = "precision" in priceFormat && typeof priceFormat.precision === "number" ? priceFormat.precision : 2;
    return this.ordered().map(({ key, pane, e }) => {
      const row = this.current.row.get(key) ?? 0;
      const paneShown = row === 0 || this.chart.panes()[row]?.visible() !== false;
      return {
        key,
        meta: e.result.meta,
        visible: e.visible,
        row: paneShown ? row : 0,
        group: groupOf({ key, pane, natural: e.natural }),
        times: e.times,
        plots: e.series.map(({ plot }) => ({
          id: plot.id,
          title: plot.title,
          kind: plot.kind,
          color: plotColor({ color: plot.color, kind: "line" }, this.palette, this.styleOf(key, plot)),
          values: plot.values,
          precision: plot.pane === "price" ? pricePrecision : e.precision,
        })),
      };
    });
  }

  /** Called after anything the legend shows changes (results, visibility, panes, theme). Returns an unsubscribe. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setVisible(key: string, visible: boolean) {
    const e = this.entries.get(key);
    if (!e || e.visible === visible) return;
    e.visible = visible;
    for (const s of e.series) s.api.applyOptions({ visible });
    this.showPanes();
    this.paintMarkers("full");
    this.changed();
  }

  /** Takes the indicator off the chart: its series, its pane and its markers. */
  remove(key: string) {
    const e = this.entries.get(key);
    if (!e) return;
    this.entries.delete(key);
    // lightweight-charts closes a pane when its last series goes.
    for (const s of e.series) this.chart.removeSeries(s.api);
    this.relayout();
    this.paintMarkers("full");
    this.changed();
  }

  /** Recolours everything for the new theme (teaktree colour names follow it). */
  setTheme(theme: Theme) {
    this.palette = drawingPalette(THEMES[theme]);
    for (const [key, e] of this.entries) {
      for (const s of e.series) s.api.applyOptions({ color: plotColor(s.plot, this.palette, this.styleOf(key, s.plot)) });
    }
    this.paintMarkers("full");
    this.changed();
  }

  /**
   * The chart swapped its main series (chart type change). Markers live on
   * the main series, so they move to the new one. Call it after the new
   * series exists and before the old one is removed.
   */
  setMainSeries(series: ISeriesApi<SeriesType>) {
    if (series === this.main) return;
    this.markerPlugin.detach();
    this.main = series;
    this.markerPlugin = createSeriesMarkers(series, []);
    this.paintMarkers("full");
  }

  /** Takes every indicator off the chart (e.g. the pair changed); they come back with the next set(). */
  clear() {
    for (const key of this.keys()) this.remove(key);
  }

  /** Removes every indicator and the markers plugin. The chart itself stays. */
  dispose() {
    this.clear();
    this.listeners.clear();
    this.markerPlugin.detach();
  }

  private add(key: string, result: IndicatorResult, times: number[], sig: string, visible: boolean) {
    const own = result.plots.filter((p) => p.pane === "own");
    const entry: Entry = {
      result,
      times,
      visible,
      sig,
      series: [],
      natural: own.length > 0 ? "own" : "price",
      precision: autoPrecision(own),
    };
    for (const plot of result.plots) {
      const options = {
        ...this.look(plot, this.styleOf(key, plot)),
        visible,
        priceLineVisible: false,
        lastValueVisible: true,
        // Made on a hidden scale of its own in the candles' pane; relayout() moves it where it belongs, before the next paint.
        priceScaleId: `tt-${key}`,
        ...(plot.kind === "line" ? { crosshairMarkerVisible: true } : {}),
        // Lines on the price chart read in the pair's price format; an own pane picks decimals from its values.
        priceFormat:
          plot.pane === "price"
            ? this.main.options().priceFormat
            : { type: "price" as const, precision: entry.precision, minMove: 10 ** -entry.precision },
      };
      const api: PlotSeries =
        plot.kind === "histogram" ? this.chart.addSeries(HistogramSeries, options, 0) : this.chart.addSeries(LineSeries, options, 0);
      api.setData(asData(toSeriesData(times, plot.values)));
      entry.series.push({ plot, api });
    }
    this.entries.set(key, entry);
  }

  /** The indicators on the chart in placement order; any the caller didn't list come last. */
  private ordered(): { key: string; pane?: string; e: Entry }[] {
    const listed = new Set(this.placement.map((p) => p.key));
    const all = [...this.placement, ...[...this.entries.keys()].filter((k) => !listed.has(k)).map((key) => ({ key }))];
    return all.flatMap((p) => {
      const e = this.entries.get(p.key);
      return e ? [{ ...p, e }] : [];
    });
  }

  /**
   * Puts every plot in its pane and on its price scale (placement.ts).
   * Plots are moved top pane first, so each target pane exists when it is
   * reached; a pane left empty is closed by lightweight-charts.
   */
  private relayout() {
    const items = this.ordered().map(({ key, pane, e }) => ({
      key,
      pane,
      natural: e.natural,
      plotPanes: e.series.map((s) => s.plot.pane),
    }));
    this.current = layout(items);
    const moves = items.flatMap((it) =>
      this.entries.get(it.key)!.series.map((s, i) => ({ api: s.api, ...this.current.plots.get(it.key)![i] })),
    );
    moves.sort((a, b) => a.pane - b.pane);
    for (const m of moves) {
      if (m.api.options().priceScaleId !== m.scale) m.api.applyOptions({ priceScaleId: m.scale });
      if (m.api.getPane().paneIndex() !== m.pane) m.api.moveToPane(Math.min(m.pane, this.chart.panes().length));
      if (m.scale !== "right") m.api.priceScale().applyOptions({ scaleMargins: { top: 0.1, bottom: 0.1 } });
    }
    this.showPanes();
  }

  /** New indicator panes start small; a pane whose indicators are all hidden takes no height. */
  private showPanes() {
    const panes = this.chart.panes();
    const shown = new Array<boolean>(panes.length).fill(false);
    for (const e of this.entries.values()) {
      if (!e.visible) continue;
      for (const s of e.series) shown[s.api.getPane().paneIndex()] = true;
    }
    panes.forEach((pane, i) => {
      if (i === 0) return;
      if (!this.sized.has(pane)) {
        this.sized.add(pane);
        pane.setStretchFactor(OWN_PANE_STRETCH);
      }
      if (pane.visible() !== shown[i]) pane.setVisible(shown[i]);
    });
  }

  private changed() {
    for (const l of this.listeners) l();
  }

  private update(key: string, entry: Entry, result: IndicatorResult, times: number[]) {
    const plan = updatePlan(entry.times, times);
    result.plots.forEach((plot, i) => {
      const s = entry.series[i];
      s.plot = plot;
      // A colour input may have changed.
      s.api.applyOptions({ color: plotColor(plot, this.palette, this.styleOf(key, plot)) });
      if (plan === "full") {
        s.api.setData(asData(toSeriesData(times, plot.values)));
      } else {
        const last = times.length - 1;
        s.api.update(asPoint(toSeriesData([times[last]], [plot.values[last]])[0]));
      }
    });
    entry.result = result;
    entry.times = times;
  }

  private paintMarkers(plan: "last" | "append" | "full") {
    const lists = [...this.entries.values()].filter((e) => e.visible).map((e) => e.result.markers);
    const markers = toChartMarkers(lists, this.times, this.palette);
    const painted = { count: markers.length, last: markerKey(markers[markers.length - 1]) };
    // A live tick can only add, drop or change markers on the newest candles;
    // if the count and the newest marker are the same, nothing changed.
    if (plan !== "full" && painted.count === this.paintedMarkers.count && painted.last === this.paintedMarkers.last) return;
    this.markerPlugin.setMarkers(asMarkers(markers));
    this.paintedMarkers = painted;
  }

}
