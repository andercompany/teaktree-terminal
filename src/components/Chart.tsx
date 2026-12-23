import { useEffect, useMemo, useRef, useState, type Dispatch, type MutableRefObject } from "react";
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  LineSeries,
  CrosshairMode,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type LogicalRange,
  type SeriesType,
  type UTCTimestamp,
} from "lightweight-charts";
import type { Candle, FeedStatus, MarketSource, Pair, Timeframe } from "../data/source";
import { timeframeSeconds } from "../data/source";
import { selectedDrawing, textBeingEdited, type ToolEvent, type ToolState } from "../drawings/tools";
import { PropertiesPanel } from "./PropertiesPanel";
import { TextEditor } from "../drawings/TextEditor";
import { DrawingsLayer, type LayerColors } from "../chart/DrawingsLayer";
import type { Theme } from "../theme";
import { THEMES, chartColors, drawingPalette, type ChartColors } from "../theme";
import type { ChartLook, ChartType } from "../settings";
import { IndicatorStyle } from "../chart/IndicatorStyle";
import type { PlotStyle } from "../indicators/contract";
import type { RiskSettings } from "../drawings/positions";
import { IndicatorLayer } from "../chart/IndicatorLayer";
import { ProfileLayer, profileColors } from "../chart/ProfileLayer";
import { marketProfileFits } from "../profile/tpo";
import { TradeHistory } from "../profile/history";
import {
  createIndicatorFeed,
  type ChartIndicator,
  type FeedRunner,
  type IndicatorError,
  type IndicatorFeed,
} from "../chart/indicatorFeed";
import { Legend } from "../chart/Legend";
import { moveUse, type MoveTarget } from "../chart/placement";
import type { IndicatorUse } from "../indicators/contract";

interface Props {
  source: MarketSource;
  pair: Pair;
  timeframe: Timeframe;
  theme: Theme;
  /** The trader's candle, line, background and grid colours (Settings). */
  look: ChartLook;
  chartType: ChartType;
  risk: RiskSettings;
  tools: ToolState;
  dispatch: Dispatch<ToolEvent>;
  onStatus: (s: FeedStatus | "error") => void;
  /** Indicators to draw, with their code. Pass a stable array (useMemo). */
  indicators: ChartIndicator[];
  runner: FeedRunner;
  /** The chart keeps its current candle list here, for the script editor's Run. */
  candlesRef: MutableRefObject<Candle[]>;
  /** A script failed on this chart's candles, or (null) works again. */
  onIndicatorError: (scriptId: string, error: IndicatorError | null) => void;
  /** The first candles for this pair and timeframe have arrived. Old idea notes become text boxes here. */
  onCandlesLoaded?: (symbol: string, timeframe: Timeframe, bars: Candle[]) => void;
  // Indicator legend (top-left). Each button shows only if its callback is passed.
  /** The legend's eye: show or hide (IndicatorUse.visible). */
  onToggleIndicator?: (scriptId: string) => void;
  onRemoveIndicator?: (scriptId: string) => void;
  /** The gear opens the line colours window; this saves a change made there (IndicatorUse.styles). */
  onStyleIndicator?: (scriptId: string, plotId: string, patch: PlotStyle) => void;
  /** The { } button: open its code in the script editor. */
  onIndicatorCode?: (scriptId: string) => void;
  /**
   * An indicator was dragged (or "Move to") to another pane. Apply the
   * update to the indicator list in view and save it, like any other change.
   */
  onMoveIndicator?: (update: (uses: IndicatorUse[]) => IndicatorUse[]) => void;
  /** Volume profile (B) and market profile (M) on the price pane. */
  volumeProfile: boolean;
  marketProfile: boolean;
}

const decimals = (tick: number) => Math.max(0, Math.min(10, Math.round(-Math.log10(tick))));

/** A candle as the series wants it: OHLC for candles, the close for line and area. */
function toData(type: ChartType, c: Candle) {
  const time = c.time as UTCTimestamp;
  return type === "candles" ? { time, open: c.open, high: c.high, low: c.low, close: c.close } : { time, value: c.close };
}

function layerColors(theme: Theme, c: ChartColors): LayerColors {
  const t = THEMES[theme];
  return { palette: drawingPalette(t), handleFill: c.background, labelText: c.background, up: t.up, down: t.down };
}

/** #rrggbb → rgba() with the given opacity. */
function alpha(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function seriesColors(type: ChartType, c: ChartColors) {
  if (type === "candles") return { upColor: c.up, downColor: c.down, wickUpColor: c.up, wickDownColor: c.down };
  if (type === "line") return { color: c.line, lineWidth: 2 as const };
  return { lineColor: c.line, lineWidth: 2 as const, topColor: alpha(c.line, 0.28), bottomColor: alpha(c.line, 0) };
}

function addMainSeries(chart: IChartApi, type: ChartType, c: ChartColors): ISeriesApi<SeriesType> {
  const def = type === "candles" ? CandlestickSeries : type === "line" ? LineSeries : AreaSeries;
  return chart.addSeries(def as typeof CandlestickSeries, { borderVisible: false, ...seriesColors(type, c) } as object);
}

export function Chart({
  source,
  pair,
  timeframe,
  theme,
  look,
  chartType,
  risk,
  tools,
  dispatch,
  onStatus,
  indicators,
  runner,
  candlesRef,
  onIndicatorError,
  onCandlesLoaded,
  onToggleIndicator,
  onRemoveIndicator,
  onStyleIndicator,
  onIndicatorCode,
  onMoveIndicator,
  volumeProfile,
  marketProfile,
}: Props) {
  const colors = useMemo(() => chartColors(theme, look), [theme, look]);
  const colorsRef = useRef(colors);
  colorsRef.current = colors;
  const box = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<SeriesType> | null>(null);
  /** The type the current series was made as, and the candles it shows (shared with the type swap). */
  const typeRef = useRef<ChartType>(chartType);
  const barsRef = useRef<Candle[]>([]);
  const timeframeRef = useRef(timeframe);
  timeframeRef.current = timeframe;
  const layerRef = useRef<DrawingsLayer | null>(null);
  const profilesRef = useRef<ProfileLayer | null>(null);
  const indicatorLayerRef = useRef<IndicatorLayer | null>(null);
  const feedRef = useRef<IndicatorFeed | null>(null);
  const onIndicatorErrorRef = useRef(onIndicatorError);
  onIndicatorErrorRef.current = onIndicatorError;
  const onCandlesLoadedRef = useRef(onCandlesLoaded);
  onCandlesLoadedRef.current = onCandlesLoaded;
  /** The indicator whose line colours window is open (the legend's gear). */
  const [styling, setStyling] = useState<string | null>(null);
  const toolsRef = useRef(tools);
  toolsRef.current = tools;
  /** The chart and its indicator layer, once made: the legend draws from them. */
  const [made, setMade] = useState<{ chart: IChartApi; layer: IndicatorLayer } | null>(null);

  // Create the chart once.
  useEffect(() => {
    const chart = createChart(box.current!, {
      autoSize: true,
      // TradingView is credited on the About screen, as their licence allows.
      layout: { attributionLogo: false, fontFamily: "'Geist Mono', ui-monospace, monospace", fontSize: 11 },
      crosshair: { mode: CrosshairMode.Normal },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 8 },
      rightPriceScale: { borderVisible: false },
    });
    const series = addMainSeries(chart, typeRef.current, colorsRef.current);
    const layer = new DrawingsLayer(layerColors(theme, colorsRef.current));
    series.attachPrimitive(layer);
    const profiles = new ProfileLayer(profileColors(theme, colorsRef.current));
    series.attachPrimitive(profiles);
    profilesRef.current = profiles;
    const indicatorLayer = new IndicatorLayer(chart, series, theme);
    const feed = createIndicatorFeed({ runner, layer: indicatorLayer, onError: (id, e) => onIndicatorErrorRef.current(id, e) });
    chartRef.current = chart;
    seriesRef.current = series;
    layerRef.current = layer;
    indicatorLayerRef.current = indicatorLayer;
    feedRef.current = feed;
    setMade({ chart, layer: indicatorLayer });
    return () => {
      setMade(null);
      feed.dispose();
      chart.remove();
      chartRef.current = seriesRef.current = layerRef.current = profilesRef.current = null;
      indicatorLayerRef.current = null;
      feedRef.current = null;
    };
  }, []);

  // Theme colours, and the trader's own chart colours over them.
  useEffect(() => {
    const t = THEMES[theme];
    const grid = { color: colors.grid ?? "transparent", visible: colors.grid !== null };
    chartRef.current?.applyOptions({
      layout: { background: { type: ColorType.Solid, color: colors.background }, textColor: t["text-secondary"] },
      grid: { vertLines: grid, horzLines: grid },
      timeScale: { borderColor: t["border-subtle"] },
      crosshair: {
        vertLine: { color: t["border-strong"], labelBackgroundColor: t["panel-header"] },
        horzLine: { color: t["border-strong"], labelBackgroundColor: t["panel-header"] },
      },
    });
    seriesRef.current?.applyOptions(seriesColors(typeRef.current, colors));
    layerRef.current?.setColors(layerColors(theme, colors));
    profilesRef.current?.setColors(profileColors(theme, colors));
    indicatorLayerRef.current?.setTheme(theme);
  }, [theme, colors]);

  // Chart type: swap the main series in place. Drawings live on the series, so
  // the layer moves to the new one; they are time + price, so nothing shifts.
  useEffect(() => {
    const chart = chartRef.current!;
    const old = seriesRef.current!;
    const layer = layerRef.current!;
    if (typeRef.current === chartType) return;
    const format = old.options().priceFormat;
    typeRef.current = chartType;
    // Add the new series BEFORE removing the old one: removing the only series in
    // the price pane deletes that pane, and the candles would land in an indicator's pane.
    const series = addMainSeries(chart, chartType, colorsRef.current);
    series.setSeriesOrder(0); // under the indicator lines, as before
    series.applyOptions({ priceFormat: format });
    series.setData(barsRef.current.map((c) => toData(chartType, c)));
    old.detachPrimitive(layer);
    series.attachPrimitive(layer);
    old.detachPrimitive(profilesRef.current!);
    series.attachPrimitive(profilesRef.current!);
    indicatorLayerRef.current!.setMainSeries(series); // markers live on the main series
    chart.removeSeries(old);
    seriesRef.current = series;
  }, [chartType]);

  // Position tools size themselves from the account size, risk % and the pair's quantity step.
  useEffect(() => {
    layerRef.current?.setRisk({ ...risk, stepSize: pair.stepSize });
  }, [risk, pair.stepSize]);

  // Load candles, page older ones on scroll-left, and stream the live candle.
  useEffect(() => {
    const chart = chartRef.current!;
    // The series can be swapped (chart type) while data streams in, so always use the current one.
    const series = () => seriesRef.current!;
    const layer = layerRef.current!;
    const profiles = profilesRef.current!;
    const feed = feedRef.current!;
    const interval = timeframeSeconds(timeframe);
    const precision = decimals(pair.tickSize);
    series().applyOptions({ priceFormat: { type: "price", precision, minMove: pair.tickSize } });

    let cancelled = false;
    let bars: Candle[] = [];
    let loading = true;
    let exhausted = false;
    let stopLive: (() => void) | null = null;

    const publish = () => {
      barsRef.current = bars;
      candlesRef.current = bars;
      series().setData(bars.map((c) => toData(typeRef.current, c)));
      layer.setData(bars, interval, precision);
      profiles.setData(bars, interval, pair.tickSize);
      feed.setCandles(bars, "full");
    };

    const loadOlder = async (range: LogicalRange | null) => {
      if (!range || loading || exhausted || bars.length === 0 || range.from > 20) return;
      loading = true;
      try {
        const older = await source.candles(pair.symbol, timeframe, { before: bars[0].time });
        if (cancelled) return;
        if (older.length === 0) {
          exhausted = true;
          return;
        }
        bars = [...older, ...bars];
        publish();
        // Keep the view where it was: every index moved right by older.length.
        chart.timeScale().setVisibleLogicalRange({ from: range.from + older.length, to: range.to + older.length });
      } catch {
        // Try again on the next scroll.
      } finally {
        loading = false;
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(loadOlder);

    barsRef.current = [];
    candlesRef.current = [];
    feed.reset(); // a new pair or timeframe: the old indicator lines come off at once
    profiles.setData([], interval, pair.tickSize);
    series().setData([]);
    source
      .candles(pair.symbol, timeframe)
      .then((first) => {
        if (cancelled) return;
        bars = first;
        publish();
        onCandlesLoadedRef.current?.(pair.symbol, timeframe, bars);
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, bars.length - 150), to: bars.length + 8 });
        loading = false;
        stopLive = source.subscribe(
          pair.symbol,
          timeframe,
          (c) => {
            const last = bars[bars.length - 1];
            if (!last || c.time < last.time) return;
            if (c.time === last.time) {
              bars[bars.length - 1] = c;
              layer.refresh(); // open P&L and outcome follow the live price
              profiles.refresh();
            } else {
              bars.push(c);
              layer.setData(bars, interval, precision);
              profiles.setData(bars, interval, pair.tickSize);
            }
            series().update(toData(typeRef.current, c));
            feed.setCandles(bars, "tick"); // the feed copies the list; bars changes in place
          },
          onStatus,
        );
      })
      .catch(() => !cancelled && onStatus("error"));

    return () => {
      cancelled = true;
      stopLive?.();
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(loadOlder);
    };
  }, [source, pair, timeframe, onStatus]);

  // The market profile counts half hours, so it takes 15m candles from the
  // engine (the last ~10 days), fetched again every minute while it is on.
  const marketOn = marketProfile && marketProfileFits(timeframe);
  useEffect(() => profilesRef.current?.setShow({ volume: volumeProfile, market: marketOn }), [volumeProfile, marketOn]);
  useEffect(() => {
    const profiles = profilesRef.current!;
    profiles.setHalfHourCandles([]);
    if (!marketOn) return;
    let stopped = false;
    const load = () =>
      source.candles(pair.symbol, "15m").then(
        (c) => !stopped && profiles.setHalfHourCandles(c),
        () => {}, // tried again in a minute
      );
    void load();
    const timer = setInterval(load, 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [source, pair.symbol, marketOn]);

  // Real trades make the volume profile exact when the trades on screen fit the budget.
  const [volumeStatus, setVolumeStatus] = useState("");
  // One history per source, so pages already fetched survive a pair or timeframe switch.
  const history = useMemo(() => new TradeHistory(source, () => profilesRef.current?.refresh()), [source]);
  useEffect(() => {
    const profiles = profilesRef.current!;
    profiles.onVolumeStatus = setVolumeStatus;
    profiles.setTrades(history, pair.symbol);
    return () => {
      history.stop();
      profiles.setTrades(null, pair.symbol);
      profiles.onVolumeStatus = null;
    };
  }, [history, pair.symbol]);

  useEffect(() => {
    // Placement first, so a new indicator's first result lands in its saved pane.
    indicatorLayerRef.current?.setPlacement(indicators.map((i) => ({ key: i.scriptId, pane: i.pane })));
    indicatorLayerRef.current?.setStyles(indicators.map((i) => ({ key: i.scriptId, styles: i.styles })));
    feedRef.current?.setIndicators(indicators);
  }, [indicators]);
  const legendInputs = useMemo(() => new Map(indicators.map((i) => [i.scriptId, i.inputs])), [indicators]);
  const onMove = onMoveIndicator
    ? (key: string, target: MoveTarget) => {
        const naturals = indicatorLayerRef.current?.naturals() ?? new Map();
        onMoveIndicator((uses) => moveUse(uses, key, target, naturals));
      }
    : undefined;

  // Repaint drawings when they change.
  useEffect(() => {
    layerRef.current?.setDrawings(tools.drawings, tools.draft, tools.selectedId, tools.textEditId);
  }, [tools.drawings, tools.draft, tools.selectedId, tools.textEditId]);

  // Pointer input → tool events. Runs in the capture phase, before the chart's
  // own handlers, so a drag on a drawing moves the drawing instead of the chart.
  useEffect(() => {
    const el = box.current!;
    const chart = chartRef.current!;
    const layer = layerRef.current!;

    const local = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      const inPane = x <= chart.timeScale().width() && y <= r.height - chart.timeScale().height();
      return { x, y, inPane };
    };
    const lockChart = (locked: boolean) => chart.applyOptions({ handleScroll: !locked, handleScale: !locked });

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const { x, y, inPane } = local(e);
      if (!inPane) return;
      const point = layer.toPoint(x, y);
      if (!point) return;
      const t = toolsRef.current;
      const hit = t.tool === "select" ? layer.findAt(x, y) : null;
      if (t.tool !== "select" || hit) {
        lockChart(true);
        el.setPointerCapture(e.pointerId);
      }
      dispatch({ type: "down", point, hit, barSeconds: timeframeSeconds(timeframeRef.current) });
    };

    const onMove = (e: PointerEvent) => {
      const { x, y, inPane } = local(e);
      const t = toolsRef.current;
      if (t.draft || t.drag) {
        const point = layer.toPoint(x, y);
        if (point) dispatch({ type: "move", point });
      }
      el.style.cursor =
        t.tool !== "select" ? "crosshair" : t.drag ? "grabbing" : inPane && layer.findAt(x, y) ? "pointer" : "";
    };

    const onUp = (e: PointerEvent) => {
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      // Stay locked while a two-click shape is still being placed.
      if (!toolsRef.current.draft) lockChart(false);
      dispatch({ type: "up" });
    };

    // Double-click a note to edit its text.
    const onDblClick = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      const hit = layer.findAt(e.clientX - r.left, e.clientY - r.top);
      const d = hit && toolsRef.current.drawings.find((x) => x.id === hit.id);
      if (d && d.kind === "text") dispatch({ type: "editText", id: d.id });
    };

    el.addEventListener("pointerdown", onDown, true);
    el.addEventListener("pointermove", onMove, true);
    el.addEventListener("pointerup", onUp, true);
    el.addEventListener("dblclick", onDblClick, true);
    return () => {
      el.removeEventListener("pointerdown", onDown, true);
      el.removeEventListener("pointermove", onMove, true);
      el.removeEventListener("pointerup", onUp, true);
      el.removeEventListener("dblclick", onDblClick, true);
    };
  }, [dispatch]);

  // A finished or cancelled shape gives the chart back its scrolling.
  useEffect(() => {
    if (!tools.draft && !tools.drag) chartRef.current?.applyOptions({ handleScroll: true, handleScale: true });
  }, [tools.draft, tools.drag]);

  // The properties window sits next to the shape's last point, kept inside the chart.
  // It lives outside the chart element, so its clicks never reach the drawing tools.
  const editing = tools.editing ? selectedDrawing(tools) : null;
  let at: { x: number; y: number } | null = null;
  if (editing && layerRef.current && box.current) {
    const last = layerRef.current.toPx(editing.points[editing.points.length - 1]);
    const PANEL_W = 268;
    const PANEL_H = 214;
    const w = box.current.clientWidth;
    const h = box.current.clientHeight;
    const x = editing.kind === "horizontal" ? 60 : (last?.x ?? 60) + 16;
    const y = (last?.y ?? 60) + 16;
    at = {
      x: Math.max(8, Math.min(x > w - PANEL_W - 80 ? x - PANEL_W - 32 : x, w - PANEL_W - 80)),
      y: Math.max(8, Math.min(y, h - PANEL_H - 8)),
    };
  }

  // The text box for the note being typed, exactly over the note on the chart.
  const typing = textBeingEdited(tools);
  const typingBox = typing && layerRef.current ? layerRef.current.textBox(typing) : null;

  // The line colours window opens under its indicator's legend row.
  const styled = styling && made ? made.layer.legend().find((e) => e.key === styling) : undefined;
  let styleAt: { x: number; top?: number; bottom?: number } | null = null;
  if (styled && made && box.current) {
    const pane = made.chart.panes()[styled.row]?.getHTMLElement()?.getBoundingClientRect();
    const top = (pane?.top ?? 0) - box.current.getBoundingClientRect().top;
    const h = box.current.clientHeight;
    // A row in the lower half (an indicator pane) opens the window upwards, so the row stays in view.
    styleAt = top + 34 > h / 2 ? { x: 8, bottom: Math.max(8, h - top - 4) } : { x: 8, top: Math.max(8, top + 34) };
  }
  const styleUse = styled ? indicators.find((i) => i.scriptId === styled.key) : undefined;

  return (
    <div className="chart-wrap">
      <div ref={box} className="chart" data-volume-profile={volumeProfile ? volumeStatus : undefined} />
      {made && (
        <Legend
          chart={made.chart}
          layer={made.layer}
          inputs={legendInputs}
          onToggle={onToggleIndicator}
          onRemove={onRemoveIndicator}
          onSettings={onStyleIndicator ? (key) => setStyling((s) => (s === key ? null : key)) : undefined}
          onCode={onIndicatorCode}
          onMove={onMove}
        />
      )}
      {editing && at && <PropertiesPanel drawing={editing} theme={theme} at={at} dispatch={dispatch} />}
      {typing && typingBox && (
        <TextEditor drawing={typing} box={typingBox} color={drawingPalette(THEMES[theme])[typing.style.color]} dispatch={dispatch} />
      )}
      {styled && styleAt && onStyleIndicator && (
        <IndicatorStyle
          key={styled.key}
          entry={styled}
          styles={styleUse?.styles ?? {}}
          theme={theme}
          at={styleAt}
          onChange={(plotId, patch) => onStyleIndicator(styled.key, plotId, patch)}
          onCode={
            onIndicatorCode &&
            (() => {
              setStyling(null);
              onIndicatorCode(styled.key);
            })
          }
          onClose={() => setStyling(null)}
        />
      )}
    </div>
  );
}
