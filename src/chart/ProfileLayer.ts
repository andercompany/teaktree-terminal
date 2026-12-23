// Paints the volume profile and the market profile (TPO) on the price pane, as
// a lightweight-charts series primitive like DrawingsLayer. The numbers come
// from profile/; this file decides what to compute for the view, recomputes at
// most every THROTTLE_MS, and paints. Prices become pixels at paint time, so a
// profile waiting for its next recompute still sits on the right prices.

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
import { rowSizeFor, volumeProfile, type Profile } from "../profile/profile";
import { MAX_PAGES, PAGE, type ExactProfile, type TradeHistory } from "../profile/history";
import { TPO_PERIOD, tpoSessions, type TpoSession } from "../profile/tpo";
import { THEMES, type ChartColors, type Theme } from "../theme";
import { logicalToX, timeToLogical } from "./coords";

export interface ProfileColors {
  /** Volume bars and the initial balance: the trader's line colour. */
  bars: string;
  /** Point of control. */
  poc: string;
  /** Letters inside the value area, and labels. */
  text: string;
  /** Letters outside the value area. */
  faint: string;
}

export function profileColors(theme: Theme, c: ChartColors): ProfileColors {
  const t = THEMES[theme];
  return { bars: c.line, poc: t.amber, text: t["text-primary"], faint: t["text-helper"] };
}

export interface ProfileShow {
  volume: boolean;
  market: boolean;
}

const THROTTLE_MS = 100;
/** Volume profile: at most this many rows over the candles on screen. */
const VOLUME_ROWS = 120;
/** Market profile: a letter row is at least this many pixels tall. */
const LETTER_ROW_PX = 14;
const DAY = 86_400;
const FONT = "10px 'Geist Mono', ui-monospace, monospace";

/** #rrggbb → rgba() with the given opacity. */
function withAlpha(hex: string, alpha: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

type RenderTarget = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export class ProfileLayer implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;

  private bars: Candle[] = [];
  private times: number[] = [];
  private interval = 60;
  private tick = 0.01;
  /** 15m candles from the engine for the market profile (the chart's own candles join them when short enough). */
  private halfHours: Candle[] = [];
  /** Bumped on every change of candles, so a recompute knows it is due. */
  private version = 0;
  private show: ProfileShow = { volume: false, market: false };
  private colors: ProfileColors;

  private volume: { key: string; profile: Profile | null; status: string } = { key: "", profile: null, status: "" };
  /** Real trades for an exact volume profile; without them it is the estimate from candles. */
  private history: TradeHistory | null = null;
  private symbol = "";
  /** Told what the volume profile is built from, whenever that changes. */
  onVolumeStatus: ((status: string) => void) | null = null;
  private market: { key: string; rowSize: number; sessions: TpoSession[] } = { key: "", rowSize: 0, sessions: [] };
  private lastRun = -Infinity;
  private lastStatus = "";
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(colors: ProfileColors) {
    this.colors = colors;
  }

  attached(param: SeriesAttachedParameter<Time>) {
    this.chart = param.chart;
    this.series = param.series;
    this.requestUpdate = param.requestUpdate;
  }

  detached() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.chart = this.series = this.requestUpdate = null;
  }

  /** The chart's candles. The array may change in place; call refresh() after a live tick. */
  setData(bars: Candle[], interval: number, tick: number) {
    this.bars = bars;
    this.times = bars.map((b) => b.time);
    this.interval = interval;
    this.tick = tick;
    this.refresh();
  }

  refresh() {
    this.version++;
    this.requestUpdate?.();
  }

  setHalfHourCandles(candles: Candle[]) {
    this.halfHours = candles;
    this.refresh();
  }

  setTrades(history: TradeHistory | null, symbol: string) {
    this.history = history;
    this.symbol = symbol;
    this.refresh();
  }

  setShow(show: ProfileShow) {
    if (!show.volume) this.history?.stop();
    this.show = show;
    this.requestUpdate?.();
  }

  setColors(colors: ProfileColors) {
    this.colors = colors;
    this.requestUpdate?.();
  }

  // ---- what to compute -------------------------------------------------

  /** The candles on screen, by index. */
  private visible(): [number, number] | null {
    const range = this.chart?.timeScale().getVisibleLogicalRange();
    if (!range || this.bars.length === 0) return null;
    const from = Math.max(0, Math.ceil(range.from));
    const to = Math.min(this.bars.length - 1, Math.floor(range.to));
    return from <= to ? [from, to] : null;
  }

  /** Market profile row size: a round price step at least LETTER_ROW_PX tall at the current price zoom. */
  private letterRowSize(): number {
    const a = this.series?.coordinateToPrice(0);
    const b = this.series?.coordinateToPrice(LETTER_ROW_PX);
    return a == null || b == null ? 0 : rowSizeFor(this.tick, Math.abs(a - b), 1);
  }

  updateAllViews() {
    const shown = this.show.volume ? this.visible() : null;
    const volumeKey = shown ? `${this.version}|${shown[0]}|${shown[1]}` : "";
    const rowSize = this.show.market ? this.letterRowSize() : 0;
    const marketKey = rowSize > 0 ? `${this.version}|${rowSize}` : "";
    if (volumeKey === this.volume.key && marketKey === this.market.key) return;

    const wait = this.lastRun + THROTTLE_MS - performance.now();
    if (wait > 0) {
      this.timer ??= setTimeout(() => {
        this.timer = undefined;
        this.requestUpdate?.();
      }, wait);
      return;
    }
    this.lastRun = performance.now();

    if (volumeKey !== this.volume.key) {
      let profile: Profile | null = null;
      let status = "";
      if (shown) {
        const bars = this.bars.slice(shown[0], shown[1] + 1);
        let low = Infinity;
        let high = -Infinity;
        for (const b of bars) {
          low = Math.min(low, b.low);
          high = Math.max(high, b.high);
        }
        const rowSize = rowSizeFor(this.tick, high - low, VOLUME_ROWS);
        const exact = this.history?.profile(this.symbol, bars[0].time * 1000, (bars[bars.length - 1].time + this.interval) * 1000, rowSize);
        if (exact?.kind === "exact") {
          profile = exact.profile;
          status = exact.trades ? `Exact · ${exact.trades.toLocaleString("en-US")} trades` : "Exact · no trades";
        } else {
          profile = volumeProfile(bars, rowSize);
          status = exact ? estimateNote(exact) : "Estimate from candles";
        }
      }
      this.volume = { key: volumeKey, profile, status };
      if (status !== this.lastStatus) {
        this.lastStatus = status;
        this.onVolumeStatus?.(status);
      }
    }
    if (marketKey !== this.market.key) {
      // Chart candles of half an hour or less add the live half hour to the engine's 15m candles.
      const candles = this.interval <= TPO_PERIOD ? this.halfHours.concat(this.bars) : this.halfHours;
      this.market = { key: marketKey, rowSize, sessions: rowSize > 0 ? tpoSessions(candles, rowSize) : [] };
    }
  }

  // ---- painting --------------------------------------------------------

  private views: readonly IPrimitivePaneView[] = [
    {
      // Under the candles: the candles stay the sharpest thing on the chart.
      zOrder: () => "bottom",
      renderer: () => ({
        draw: (target: RenderTarget) =>
          target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
            if (this.show.market) this.paintMarket(ctx, mediaSize.width, mediaSize.height);
            if (this.show.volume) this.paintVolume(ctx, mediaSize.width);
          }),
      }),
    },
    {
      // The POC / VAH / VAL names over the candles, so they stay readable.
      zOrder: () => "top",
      renderer: () => ({
        draw: (target: RenderTarget) =>
          target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
            if (this.show.volume) this.paintVolumeLabels(ctx, mediaSize.width);
          }),
      }),
    },
  ];

  paneViews(): readonly IPrimitivePaneView[] {
    return this.views;
  }

  private y(price: number): number | null {
    return this.series?.priceToCoordinate(price) ?? null;
  }

  private x(time: number): number | null {
    const logical = timeToLogical(this.times, this.interval, time) as Logical;
    const ts = this.chart?.timeScale();
    return ts ? logicalToX((l) => ts.logicalToCoordinate(l as Logical), logical) : null;
  }

  /** The profile's column: the right quarter of the pane, at most 240 px. */
  private static column(width: number) {
    return Math.min(240, width * 0.25);
  }

  /** Bars at the right edge of the pane, growing left; value area stronger, POC line across the pane. */
  private paintVolume(ctx: CanvasRenderingContext2D, width: number) {
    const p = this.volume.profile;
    if (!p) return;
    const { bars, poc } = this.colors;
    const maxW = ProfileLayer.column(width);
    const most = Math.max(...p.rows.map((r) => r.volume));
    const vah = this.y(p.vah);
    const val = this.y(p.val);
    if (vah !== null && val !== null) {
      ctx.fillStyle = withAlpha(bars, 0.06);
      ctx.fillRect(width - maxW, vah, maxW, val - vah);
    }
    for (const row of p.rows) {
      const top = this.y(row.price + p.rowSize);
      const bottom = this.y(row.price);
      if (top === null || bottom === null || row.volume === 0) continue;
      const h = bottom - top;
      const gap = h > 3 ? 1 : 0;
      const w = Math.max(1, (row.volume / most) * maxW);
      ctx.fillStyle = withAlpha(bars, row.price >= p.val && row.price < p.vah ? 0.5 : 0.22);
      ctx.fillRect(width - w, top + gap, w, Math.max(1, h - gap));
    }
    const pocY = this.y(p.poc);
    if (pocY !== null) {
      ctx.strokeStyle = poc;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(pocY) + 0.5);
      ctx.lineTo(width, Math.round(pocY) + 0.5);
      ctx.stroke();
    }
  }

  private paintVolumeLabels(ctx: CanvasRenderingContext2D, width: number) {
    ctx.font = FONT;
    if (this.volume.status) {
      // What the profile is built from, at the top of its column.
      ctx.textBaseline = "top";
      ctx.textAlign = "right";
      ctx.fillStyle = this.colors.faint;
      ctx.fillText(this.volume.status, width - 6, 6);
    }
    const p = this.volume.profile;
    if (!p) return;
    const x = width - ProfileLayer.column(width) - 4;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    for (const [name, price, color] of [
      ["VAH", p.vah, this.colors.text],
      ["POC", p.poc, this.colors.poc],
      ["VAL", p.val, this.colors.text],
    ] as const) {
      const y = this.y(price);
      if (y === null) continue;
      ctx.fillStyle = color;
      ctx.fillText(name, x, y);
    }
    ctx.textAlign = "left";
  }

  /**
   * Each day from its start: one letter per half hour in every row it traded
   * in. Value-area rows bright, POC row in the POC colour, the initial balance
   * as a bar left of the letters. When the days on screen are too narrow for
   * their letters, every row becomes one block as long as its letters would be.
   */
  private paintMarket(ctx: CanvasRenderingContext2D, width: number, height: number) {
    const { rowSize, sessions } = this.market;
    const { bars, poc, text, faint } = this.colors;
    const shown = sessions.flatMap((s) => {
      const x0 = this.x(s.start);
      const x1 = this.x(s.start + DAY);
      return x0 === null || x1 === null || x1 < 0 || x0 > width ? [] : [{ s, x0, x1 }];
    });
    if (shown.length === 0) return;
    ctx.font = FONT;
    ctx.textBaseline = "middle";
    const advance = ctx.measureText("M").width;
    const most = Math.max(...shown.flatMap(({ s }) => s.rows.map((r) => r.letters.length)));
    const cell = Math.min(advance, (shown[0].x1 - shown[0].x0 - 8) / most);
    const letters = cell >= advance;
    for (const { s, x0, x1 } of shown) {
      // A day that began off screen starts at the left edge, so its letters stay in view.
      const left = Math.max(x0, 0) + 4;
      ctx.save();
      ctx.beginPath();
      ctx.rect(left - 4, 0, x1 - left + 4, height);
      ctx.clip();
      for (const row of s.rows) {
        if (!row.letters) continue;
        const top = this.y(row.price + rowSize);
        const bottom = this.y(row.price);
        if (top === null || bottom === null) continue;
        const isPoc = row.price < s.poc && s.poc < row.price + rowSize;
        const color = isPoc ? poc : row.price >= s.val && row.price < s.vah ? text : faint;
        if (letters) {
          ctx.fillStyle = color;
          ctx.fillText(row.letters, left, (top + bottom) / 2);
        } else {
          ctx.fillStyle = withAlpha(color, isPoc ? 0.6 : 0.3);
          ctx.fillRect(left, top + 1, row.letters.length * cell, Math.max(1, bottom - top - 2));
        }
      }
      const ibTop = this.y(s.ibHigh);
      const ibBottom = this.y(s.ibLow);
      if (ibTop !== null && ibBottom !== null) {
        ctx.fillStyle = bars;
        ctx.fillRect(left - 4, ibTop, 2, Math.max(2, ibBottom - ibTop));
      }
      ctx.restore();
    }
  }
}

const compact = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n);

/** Why the volume profile is still the estimate from candles. */
function estimateNote(e: Exclude<ExactProfile, { kind: "exact" }>): string {
  if (e.kind === "loading") return e.total ? `Estimate · loading trades ${Math.floor((100 * e.done) / e.total)}%` : "Estimate · finding trades";
  if (e.kind === "too-many") return `Estimate · ${compact(e.trades)} trades, exact up to ${compact(MAX_PAGES * PAGE)}`;
  return "Estimate · trades unavailable";
}
