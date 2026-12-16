// App settings the engine stores: one small file. Unknown or broken values
// fall back to the defaults, so an old or hand-edited file never stops the app.

import { parseIdeaTabs, type IdeaTabsState } from "./ideas/model";
import type { IndicatorUse } from "./indicators/contract";
import { parseIndicatorUses } from "./scripts/model";
import { parseLayout, type SavedLayout } from "./layout/model";

export const CHART_TYPES = ["candles", "line", "area"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/**
 * The chart's own colours, set in Settings. null = the theme's colour, so a
 * colour the trader never touched still switches with dark and light mode.
 */
export interface ChartLook {
  /** Rising candles (body and wick). */
  up: string | null;
  /** Falling candles (body and wick). */
  down: string | null;
  /** The line and area chart types. */
  line: string | null;
  background: string | null;
  grid: boolean;
}

export const DEFAULT_LOOK: ChartLook = { up: null, down: null, line: null, background: null, grid: true };

const HEX6 = /^#[0-9a-f]{6}$/i;
const hexOrNull = (v: unknown) => (typeof v === "string" && HEX6.test(v) ? v.toLowerCase() : null);

/** Reads the chart colours from untrusted JSON; each bad value falls back on its own. */
export function parseLook(v: unknown): ChartLook {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  return {
    up: hexOrNull(o.up),
    down: hexOrNull(o.down),
    line: hexOrNull(o.line),
    background: hexOrNull(o.background),
    grid: typeof o.grid === "boolean" ? o.grid : DEFAULT_LOOK.grid,
  };
}

/** The trade tape (Shift+T). */
export interface TapeSettings {
  /**
   * A trade worth at least this much (price × size, in the pair's quote
   * currency) is big: highlighted, and kept by bigOnly. One value per quote
   * currency, so USDT and BTC pairs each keep theirs; see bigTrade.
   */
  big: Record<string, number>;
  bigOnly: boolean;
}

/** About the biggest 1% of BTCUSDT trades (2026-12-16: 11 of the last 1000). */
export const DEFAULT_BIG_TRADE = 10_000;

/** The big-trade value for a quote currency. */
export const bigTrade = (tape: TapeSettings, quote: string) => tape.big[quote] ?? DEFAULT_BIG_TRADE;

/** Reads the tape settings from untrusted JSON; each bad value falls back on its own. */
export function parseTape(v: unknown): TapeSettings {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  const big: Record<string, number> = {};
  if (typeof o.big === "object" && o.big !== null) {
    for (const [quote, x] of Object.entries(o.big).slice(0, 64)) {
      if (/^[A-Z0-9]{1,20}$/.test(quote) && typeof x === "number" && Number.isFinite(x) && x >= 0) big[quote] = x;
    }
  }
  return { big, bigOnly: typeof o.bigOnly === "boolean" ? o.bigOnly : false };
}

export interface Settings {
  chartType: ChartType;
  /** Candle, line, background and grid colours. */
  look: ChartLook;
  /** Account size for the position tools, in the pair's quote currency. */
  accountSize: number;
  /** Percent of the account risked per trade, e.g. 1 = 1%. */
  riskPct: number;
  /** Open trade-idea tabs, left to right, and the active one (null = the Chart tab). */
  ideaTabs: IdeaTabsState;
  /** Indicators on the plain Chart tab (trade ideas keep their own). */
  chartIndicators: IndicatorUse[];
  /** The panel layout, one for the whole app. null = the default layout. */
  layout: SavedLayout | null;
  /** Volume profile (B) and market profile (M) on the price pane. */
  volumeProfile: boolean;
  marketProfile: boolean;
  tape: TapeSettings;
}

// ideaTabs is a literal, not NO_TABS from ideas/model: the two files import each
// other, so neither may use the other's values at load time.
export const DEFAULT_SETTINGS: Settings = {
  chartType: "candles",
  look: DEFAULT_LOOK,
  accountSize: 10_000,
  riskPct: 1,
  ideaTabs: { open: [], active: null },
  chartIndicators: [],
  layout: null,
  volumeProfile: false,
  marketProfile: false,
  tape: { big: {}, bigOnly: false },
};

export const SETTINGS_FORMAT = "teaktree-settings";
export const SETTINGS_VERSION = 1;

const positive = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** Reads settings from untrusted JSON. Never throws. */
export function parseSettings(json: string | null): Settings {
  let o: Record<string, unknown> = {};
  try {
    const data: unknown = json ? JSON.parse(json) : {};
    if (typeof data === "object" && data !== null) o = data as Record<string, unknown>;
  } catch {
    // Broken file: defaults.
  }
  const tabs = typeof o.ideaTabs === "object" && o.ideaTabs !== null ? (o.ideaTabs as Record<string, unknown>) : {};
  return {
    chartType: CHART_TYPES.includes(o.chartType as ChartType) ? (o.chartType as ChartType) : DEFAULT_SETTINGS.chartType,
    look: parseLook(o.look),
    accountSize: positive(o.accountSize) ? o.accountSize : DEFAULT_SETTINGS.accountSize,
    riskPct: positive(o.riskPct) && o.riskPct <= 100 ? o.riskPct : DEFAULT_SETTINGS.riskPct,
    ideaTabs: parseIdeaTabs(tabs.open, tabs.active),
    chartIndicators: parseIndicatorUses(o.chartIndicators),
    layout: parseLayout(o.layout),
    volumeProfile: o.volumeProfile === true,
    marketProfile: o.marketProfile === true,
    tape: parseTape(o.tape),
  };
}

export function settingsFile(s: Settings): string {
  return JSON.stringify({ format: SETTINGS_FORMAT, version: SETTINGS_VERSION, ...s });
}

/** The next chart type, for the C shortcut. */
export const nextChartType = (t: ChartType): ChartType => CHART_TYPES[(CHART_TYPES.indexOf(t) + 1) % CHART_TYPES.length];
