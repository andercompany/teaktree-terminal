// Draws the user's drawings on the chart (a lightweight-charts series primitive)
// and answers "what is under the pointer?". All tool behaviour lives in
// drawings/tools.ts; this file only converts and paints.

import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";
import type { Candle } from "../data/source";
import { isPosition, type Drawing, type DrawingColor, type Point, type PositionKind } from "../drawings/model";
import { openPnl, positionOutcome, positionStats, type RiskSettings } from "../drawings/positions";
import type { Hit } from "../drawings/tools";
import { distToSegment, logicalToTime, logicalToX, type Px, timeToLogical } from "./coords";
import { hitTextBox, layoutTextBox, textFont, TEXT_PAD_X, TEXT_PAD_Y, type TextBoxLayout } from "./textBox";

export interface LayerColors {
  /** Hex colour for each drawing colour name, for the current theme. */
  palette: Record<DrawingColor, string>;
  handleFill: string;
  /** Text on a filled price tag. */
  labelText: string;
  /** Profit and loss zones of the position tools. */
  up: string;
  down: string;
}

const money = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qty = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 8 });
const signed = (n: number) => (n >= 0 ? "+" : "−") + money(Math.abs(n));

/** #rrggbb → rgba() with the given opacity, for rectangle fills. */
function withAlpha(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const HIT_TOLERANCE = 6;
const HANDLE_RADIUS = 5;

type RenderTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export class DrawingsLayer implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;

  private drawings: Drawing[] = [];
  private draft: Drawing | null = null;
  private selectedId: string | null = null;
  /** A note whose text box is open: the editor shows its words, so the canvas skips them. */
  private hiddenTextId: string | null = null;
  private measureCtx: CanvasRenderingContext2D | null = null;
  private bars: Candle[] = [];
  private times: number[] = [];
  private risk: RiskSettings & { stepSize: number } = { accountSize: 0, riskPct: 0, stepSize: 0 };
  private interval = 60;
  private precision = 2;
  colors: LayerColors;

  constructor(colors: LayerColors) {
    this.colors = colors;
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached() {
    this.chart = this.series = this.requestUpdate = null;
  }

  /** The candles on screen. The array may be updated in place; call refresh() after a live tick. */
  setData(bars: Candle[], interval: number, precision: number) {
    this.bars = bars;
    this.times = bars.map((b) => b.time);
    this.interval = interval;
    this.precision = precision;
    this.requestUpdate?.();
  }

  refresh() {
    this.requestUpdate?.();
  }

  setRisk(risk: RiskSettings & { stepSize: number }) {
    this.risk = risk;
    this.requestUpdate?.();
  }

  setDrawings(drawings: Drawing[], draft: Drawing | null, selectedId: string | null, textEditId: string | null = null) {
    this.drawings = drawings;
    this.draft = draft;
    this.selectedId = selectedId;
    this.hiddenTextId = textEditId;
    this.requestUpdate?.();
  }

  setColors(colors: LayerColors) {
    this.colors = colors;
    this.requestUpdate?.();
  }

  // ---- coordinate conversion -------------------------------------------

  toPx(p: Point): Px | null {
    if (!this.chart || !this.series) return null;
    const logical = timeToLogical(this.times, this.interval, p.time) as Logical;
    const ts = this.chart.timeScale();
    const x = logicalToX((l) => ts.logicalToCoordinate(l as Logical), logical);
    const y = this.series.priceToCoordinate(p.price);
    return x === null || y === null ? null : { x, y };
  }

  /** Pixel → chart point. Time snaps to the nearest bar, like TradingView. */
  toPoint(x: number, y: number): Point | null {
    if (!this.chart || !this.series || this.times.length === 0) return null;
    const logical = this.chart.timeScale().coordinateToLogical(x);
    const price = this.series.coordinateToPrice(y);
    if (logical === null || price === null) return null;
    return { time: logicalToTime(this.times, this.interval, Math.round(logical)), price };
  }

  /** Text width with a note's font, for wrapping and hit-testing outside a paint. */
  private measurer(font: string): (s: string) => number {
    if (!this.measureCtx) this.measureCtx = document.createElement("canvas").getContext("2d");
    const ctx = this.measureCtx;
    if (!ctx) return (s) => s.length * 7;
    return (s) => {
      ctx.font = font;
      return ctx.measureText(s).width;
    };
  }

  /** Where a note box is on screen, in pixels inside the chart; null if it is not a note or off the chart. */
  textBox(d: Drawing): TextBoxLayout | null {
    if (d.kind !== "text" || !d.text) return null;
    const anchor = this.toPx(d.points[0]);
    if (!anchor) return null;
    const paneWidth = this.chart ? this.chart.timeScale().width() : Infinity;
    return layoutTextBox(d.text.body, d.text.size, d.text.pointer, anchor, this.measurer(textFont(d.text.size)), paneWidth);
  }

  findAt(x: number, y: number): Hit {
    const p = { x, y };
    // Topmost (last drawn) first.
    for (let i = this.drawings.length - 1; i >= 0; i--) {
      const d = this.drawings[i];
      const px = d.points.map((pt) => this.toPx(pt));
      if (px.some((q) => q === null)) continue;
      const [a, b] = px as Px[];
      if (d.kind === "text") {
        // A note moves as a whole; it has no handles.
        const box = this.textBox(d);
        if (box && hitTextBox(box, x, y, 2)) return { id: d.id, handle: null };
        continue;
      }
      // Handles (the end points) win over the body, so a line can be stretched.
      if (d.kind !== "horizontal") {
        const h = px.findIndex((q) => Math.hypot(x - q!.x, y - q!.y) <= HANDLE_RADIUS + 3);
        if (h >= 0) return { id: d.id, handle: h };
      }
      if (isPosition(d.kind)) {
        // Body: the box from the start to the end, between stop and target.
        const [e, st, tg] = px as Px[];
        const inX = x >= Math.min(e.x, st.x) - HIT_TOLERANCE && x <= Math.max(e.x, st.x) + HIT_TOLERANCE;
        const inY = y >= Math.min(st.y, tg.y) - HIT_TOLERANCE && y <= Math.max(st.y, tg.y) + HIT_TOLERANCE;
        if (inX && inY) return { id: d.id, handle: null };
      }
      if (d.kind === "horizontal" && Math.abs(y - a.y) <= HIT_TOLERANCE) return { id: d.id, handle: null };
      if (d.kind === "trendline" && distToSegment(p, a, b) <= HIT_TOLERANCE) return { id: d.id, handle: null };
      if (d.kind === "rectangle") {
        const inX = x >= Math.min(a.x, b.x) - HIT_TOLERANCE && x <= Math.max(a.x, b.x) + HIT_TOLERANCE;
        const inY = y >= Math.min(a.y, b.y) - HIT_TOLERANCE && y <= Math.max(a.y, b.y) + HIT_TOLERANCE;
        if (inX && inY) return { id: d.id, handle: null };
      }
    }
    return null;
  }

  // ---- painting --------------------------------------------------------

  paneViews(): readonly IPrimitivePaneView[] {
    return [{ zOrder: () => "top", renderer: () => this.renderer }];
  }

  private renderer: IPrimitivePaneRenderer = {
    draw: (target: RenderTarget) => {
      target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
        const all = this.draft ? [...this.drawings, this.draft] : this.drawings;
        for (const d of all) this.paint(ctx, d, mediaSize.width);
      });
    },
  };

  private paint(ctx: CanvasRenderingContext2D, d: Drawing, width: number) {
    const px = d.points.map((pt) => this.toPx(pt));
    if (px.some((q) => q === null)) return;
    if (isPosition(d.kind)) return this.paintPosition(ctx, d, d.kind, px as Px[]);
    if (d.kind === "text") return this.paintText(ctx, d);
    const [a, b] = px as Px[];
    const selected = d.id === this.selectedId || d === this.draft;
    const color = this.colors.palette[d.style.color];
    ctx.save();
    ctx.lineWidth = d.style.width;
    ctx.strokeStyle = color;
    ctx.setLineDash(d.style.dashed ? [6, 4] : []);

    if (d.kind === "trendline") {
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else if (d.kind === "rectangle") {
      ctx.fillStyle = withAlpha(color, 0.12);
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      ctx.fillRect(x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.strokeRect(x, y, Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    } else {
      ctx.beginPath();
      ctx.moveTo(0, a.y);
      ctx.lineTo(width, a.y);
      ctx.stroke();
      // Price tag at the right edge of the pane.
      const text = d.points[0].price.toFixed(this.precision);
      ctx.font = "11px 'Geist Mono', ui-monospace, monospace";
      const w = ctx.measureText(text).width + 10;
      ctx.fillStyle = color;
      ctx.fillRect(width - w, a.y - 9, w, 18);
      ctx.fillStyle = this.colors.labelText;
      ctx.textBaseline = "middle";
      ctx.fillText(text, width - w + 5, a.y);
    }

    // Selected: square handles on the end points (a horizontal line gets one at its left).
    if (selected) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1.5;
      const ends = d.kind === "horizontal" ? [{ x: 24, y: a.y }] : [a, b];
      for (const p of ends) {
        ctx.fillStyle = this.colors.handleFill;
        ctx.fillRect(p.x - HANDLE_RADIUS, p.y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
        ctx.strokeRect(p.x - HANDLE_RADIUS, p.y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
      }
    }
    ctx.restore();
  }

  /** A note box: tinted fill, a border in the drawing colour, the words, and the arrow if on. */
  private paintText(ctx: CanvasRenderingContext2D, d: Drawing) {
    const box = this.textBox(d);
    if (!box || !d.text) return;
    const color = this.colors.palette[d.style.color];
    const selected = d.id === this.selectedId;
    const editing = d.id === this.hiddenTextId;
    ctx.save();
    if (box.pointer) {
      // Arrow from the box's bottom corner nearest the spot, with a dot on the spot.
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(box.flipped ? box.x + box.w : box.x, box.y + box.h);
      ctx.lineTo(box.anchor.x, box.anchor.y);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(box.anchor.x, box.anchor.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!editing) {
      ctx.fillStyle = this.colors.handleFill;
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.fillStyle = withAlpha(color, 0.12);
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeStyle = color;
      ctx.lineWidth = selected ? 2 : 1;
      ctx.setLineDash(selected ? [4, 3] : []);
      ctx.strokeRect(box.x + 0.5, box.y + 0.5, box.w - 1, box.h - 1);
      ctx.setLineDash([]);
      ctx.fillStyle = color;
      ctx.font = textFont(d.text.size);
      ctx.textBaseline = "middle";
      box.lines.forEach((line, i) => {
        ctx.fillText(line, box.x + TEXT_PAD_X, box.y + TEXT_PAD_Y + box.lineHeightPx * (i + 0.5));
      });
    }
    ctx.restore();
  }

  /** A filled tag with text; `above` puts it above y, otherwise below. */
  private tag(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fill: string, above: boolean) {
    ctx.font = "11px 'Geist Mono', ui-monospace, monospace";
    const w = ctx.measureText(text).width + 10;
    const top = above ? y - 20 : y + 2;
    ctx.fillStyle = fill;
    ctx.fillRect(x, top, w, 18);
    ctx.fillStyle = this.colors.labelText;
    ctx.textBaseline = "middle";
    ctx.fillText(text, x + 5, top + 9);
  }

  private paintPosition(ctx: CanvasRenderingContext2D, d: Drawing, kind: PositionKind, [e, st, tg]: Px[]) {
    const s = positionStats(kind, d.points, this.risk, this.risk.stepSize);
    const outcome = positionOutcome(kind, d.points, this.bars);
    const { up, down } = this.colors;
    const x0 = Math.min(e.x, st.x);
    const w = Math.max(Math.abs(st.x - e.x), 1);
    const fix = (n: number) => n.toFixed(this.precision);
    ctx.save();

    // Reward zone (entry → target) and risk zone (entry → stop).
    ctx.fillStyle = withAlpha(up, 0.16);
    ctx.fillRect(x0, Math.min(e.y, tg.y), w, Math.abs(tg.y - e.y));
    ctx.fillStyle = withAlpha(down, 0.16);
    ctx.fillRect(x0, Math.min(e.y, st.y), w, Math.abs(st.y - e.y));

    // Entry line.
    const color = this.colors.palette[d.style.color];
    ctx.strokeStyle = color;
    ctx.lineWidth = d.style.width;
    ctx.setLineDash(d.style.dashed ? [6, 4] : []);
    ctx.beginPath();
    ctx.moveTo(x0, e.y);
    ctx.lineTo(x0 + w, e.y);
    ctx.stroke();

    // Target and stop tags sit outside their zone's far edge; the summary on the entry line.
    const targetAbove = tg.y < e.y;
    this.tag(ctx, `Target ${fix(s.target)} · ${s.targetPct.toFixed(2)}% · +${money(s.gainAtTarget)}`, x0, tg.y, up, targetAbove);
    this.tag(ctx, `Stop ${fix(s.stop)} · ${s.stopPct.toFixed(2)}% · −${money(s.lossAtStop)}`, x0, st.y, down, !targetAbove);

    const last = this.bars[this.bars.length - 1];
    const result =
      outcome === "target"
        ? `Target hit +${money(s.gainAtTarget)}`
        : outcome === "stop"
          ? `Stop hit −${money(s.lossAtStop)}`
          : outcome === "both"
            ? "Stop and target in one candle"
            : outcome === "expired"
              ? "Expired"
              : outcome === "waiting"
                ? "Waiting for entry"
                : `P&L ${signed(openPnl(s, last.close))}`;
    const side = kind === "long" ? "Long" : "Short";
    this.tag(ctx, `${side} · R:R ${s.rr.toFixed(2)} · Size ${qty(s.size)} · ${result}`, x0, e.y, color, !targetAbove);

    if (d.id === this.selectedId) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = color;
      for (const p of [e, st, tg]) {
        ctx.fillStyle = this.colors.handleFill;
        ctx.fillRect(p.x - HANDLE_RADIUS, p.y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
        ctx.strokeRect(p.x - HANDLE_RADIUS, p.y - HANDLE_RADIUS, HANDLE_RADIUS * 2, HANDLE_RADIUS * 2);
      }
    }
    ctx.restore();
  }
}
