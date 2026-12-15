// A trade idea: one saved chart setup (pair, timeframe, chart type, drawings,
// indicators). The trader's notes are text drawings on the chart; the old
// separate note field is only read to turn it into one (migrateIdeaNote). Each idea OWNS its copy of the drawings,
// so two ideas on the same pair never fight over one rectangle. The plain
// per-pair chart stays the default "untitled" workspace with its own file.
//
// Same rules as the drawings file: untrusted JSON in, broken parts skipped,
// a file from a newer app refused with a clear message.

import { TIMEFRAMES, type Timeframe } from "../data/source";
import { DEFAULT_STYLE, DEFAULT_TEXT_LOOK, parseDrawing, type Drawing } from "../drawings/model";
import type { IndicatorUse, InputValue } from "../indicators/contract";
import { CHART_TYPES, DEFAULT_SETTINGS, type ChartType } from "../settings";
import { isPaneName, parsePlotStyles } from "../scripts/model";

export const IDEA_FORMAT = "teaktree-idea";
/** 2: notes became text drawings on the chart. Version-1 files still open; their note is moved into a box. */
export const IDEA_VERSION = 2;

export const DEFAULT_TIMEFRAME: Timeframe = "1h";
/** Longest title kept; longer ones are cut, so a pasted essay can't break the tab strip. */
export const MAX_TITLE = 80;

export interface TradeIdea {
  format: typeof IDEA_FORMAT;
  version: number;
  /** Letters, digits, - and _ only: the Rust engine uses it as a file name. */
  id: string;
  title: string;
  symbol: string;
  timeframe: Timeframe;
  chartType: ChartType;
  drawings: Drawing[];
  indicators: IndicatorUse[];
  /**
   * @deprecated The old separate note. Notes are text drawings now; this is
   * only read from older files so migrateIdeaNote can turn it into one, and
   * is "" once that has happened. New ideas always have "".
   */
  note: string;
  /** Milliseconds since 1970 (Date.now()). */
  createdAt: number;
  updatedAt: number;
}

/** Safe as a file name on every OS, and no path tricks like "../". */
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
export const isIdeaId = (id: unknown): id is string => typeof id === "string" && ID_PATTERN.test(id);

/** A fresh id. Callers pass ids in, so tests stay deterministic. */
export const makeIdeaId = () => crypto.randomUUID();

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const TIMEFRAME_IDS = TIMEFRAMES.map((t) => t.id);

const cleanTitle = (t: string) => t.replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
// Just the pair: the tab already shows the live timeframe, so a frozen "1h" in the title would go stale.
const defaultTitle = (symbol: string, _timeframe?: Timeframe) => symbol;

/** Deep copy, so an idea never shares a drawing object with the chart it came from. */
const copyDrawings = (ds: Drawing[]): Drawing[] =>
  ds.map((d) => ({
    ...d,
    points: d.points.map((p) => ({ ...p })),
    style: { ...d.style },
    ...(d.text ? { text: { ...d.text } } : {}),
  }));
const copyIndicators = (us: IndicatorUse[]): IndicatorUse[] =>
  us.map((u) => ({ ...u, inputs: { ...u.inputs }, ...(u.styles ? { styles: structuredClone(u.styles) } : {}) }));

/** Saves the current chart as a new idea. The title starts as the pair ("BTCUSDT"); the user renames it. */
export function newIdea(
  symbol: string,
  timeframe: Timeframe,
  chartType: ChartType,
  drawings: Drawing[],
  now: number,
  id: string,
  indicators: IndicatorUse[] = [],
): TradeIdea {
  return {
    format: IDEA_FORMAT,
    version: IDEA_VERSION,
    id,
    title: defaultTitle(symbol, timeframe),
    symbol,
    timeframe,
    chartType,
    drawings: copyDrawings(drawings),
    indicators: copyIndicators(indicators),
    note: "",
    createdAt: now,
    updatedAt: now,
  };
}

/** A copy with a new id and "(copy)" on the title; its own drawings from here on. */
export function duplicateIdea(idea: TradeIdea, now: number, id: string): TradeIdea {
  return {
    ...idea,
    id,
    title: cleanTitle(`${idea.title} (copy)`),
    drawings: copyDrawings(idea.drawings),
    indicators: copyIndicators(idea.indicators),
    createdAt: now,
    updatedAt: now,
  };
}

export type IdeaChanges = Partial<
  Pick<TradeIdea, "title" | "symbol" | "timeframe" | "chartType" | "drawings" | "indicators" | "note">
>;

/** Every edit goes through here, so updatedAt (the list order) is always right. */
export function editIdea(idea: TradeIdea, changes: IdeaChanges, now: number): TradeIdea {
  const next = { ...idea, ...changes, updatedAt: now };
  if (changes.title !== undefined) next.title = cleanTitle(changes.title) || idea.title;
  return next;
}

/** An empty or blank title keeps the old one. */
export const renameIdea = (idea: TradeIdea, title: string, now: number) => editIdea(idea, { title }, now);

export function toIdeaFile(idea: TradeIdea): TradeIdea {
  return { ...idea, format: IDEA_FORMAT, version: IDEA_VERSION };
}

/** Bad entries are dropped one by one; a bad input value drops only that value. */
function parseIndicator(v: unknown): IndicatorUse | null {
  if (typeof v !== "object" || v === null) return null;
  const { scriptId, inputs, visible, pane, styles } = v as Record<string, unknown>;
  if (typeof scriptId !== "string" || scriptId === "") return null;
  const clean: Record<string, InputValue> = {};
  if (typeof inputs === "object" && inputs !== null && !Array.isArray(inputs)) {
    for (const [k, x] of Object.entries(inputs)) {
      if (isNum(x) || typeof x === "boolean" || typeof x === "string") clean[k] = x;
    }
  }
  const use: IndicatorUse = { scriptId, inputs: clean, visible: typeof visible === "boolean" ? visible : true };
  // Where it was dragged to, and the trader's line colours, come back with the idea.
  if (isPaneName(pane)) use.pane = pane;
  const look = parsePlotStyles(styles);
  if (look) use.styles = look;
  return use;
}

export type IdeaParseResult =
  | { ok: true; idea: TradeIdea; skipped: number }
  | { ok: false; error: string };

/**
 * Reads an idea file from untrusted JSON (disk or an imported file).
 * Refused: not JSON, not an idea, a newer version, no usable id or symbol.
 * Tolerated: broken drawings and indicators are skipped (counted in
 * `skipped`), unknown timeframe or chart type fall back to the defaults,
 * a missing title becomes the symbol.
 */
export function parseIdeaFile(json: string): IdeaParseResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: "Not a JSON file." };
  }
  if (typeof data !== "object" || data === null) return { ok: false, error: "Not a trade idea file." };
  const o = data as Record<string, unknown>;
  if (o.format !== IDEA_FORMAT) return { ok: false, error: "Not a teaktree trade idea file." };
  if (!isNum(o.version) || o.version > IDEA_VERSION) {
    return { ok: false, error: "This file was made by a newer version of teaktree terminal." };
  }
  if (!isIdeaId(o.id)) return { ok: false, error: "The file has no valid id." };
  if (typeof o.symbol !== "string" || o.symbol === "") return { ok: false, error: "The file has no symbol." };

  const timeframe = TIMEFRAME_IDS.includes(o.timeframe as Timeframe) ? (o.timeframe as Timeframe) : DEFAULT_TIMEFRAME;
  const chartType = CHART_TYPES.includes(o.chartType as ChartType) ? (o.chartType as ChartType) : DEFAULT_SETTINGS.chartType;
  const rawDrawings = Array.isArray(o.drawings) ? o.drawings : [];
  const rawIndicators = Array.isArray(o.indicators) ? o.indicators : [];
  const drawings = rawDrawings.map(parseDrawing).filter((d): d is Drawing => d !== null);
  const indicators = rawIndicators.map(parseIndicator).filter((u): u is IndicatorUse => u !== null);
  const title = typeof o.title === "string" ? cleanTitle(o.title) : "";
  const createdAt = isNum(o.createdAt) ? o.createdAt : 0;

  return {
    ok: true,
    idea: {
      format: IDEA_FORMAT,
      version: IDEA_VERSION,
      id: o.id,
      title: title || defaultTitle(o.symbol, timeframe),
      symbol: o.symbol,
      timeframe,
      chartType,
      drawings,
      indicators,
      note: typeof o.note === "string" ? o.note : "",
      createdAt,
      updatedAt: isNum(o.updatedAt) ? o.updatedAt : createdAt,
    },
    skipped: rawDrawings.length - drawings.length + (rawIndicators.length - indicators.length),
  };
}

/**
 * An imported idea never overwrites one already saved: if its id is taken it
 * gets a new one (the title stays, so the user sees both and decides).
 */
export function ideaForImport(idea: TradeIdea, existingIds: Iterable<string>, makeId: () => string): TradeIdea {
  const taken = new Set(existingIds);
  if (!taken.has(idea.id)) return idea;
  let id = makeId();
  while (taken.has(id)) id = makeId();
  return { ...idea, id };
}

// ---- open tabs ----
// Pure helpers for the tab strip. `active: null` is the fixed "Chart" tab.

export interface IdeaTabsState {
  open: string[];
  active: string | null;
}

export const NO_TABS: IdeaTabsState = { open: [], active: null };

/** Opens (or just focuses) an idea's tab; new tabs go on the right. */
export function openTab(s: IdeaTabsState, id: string): IdeaTabsState {
  return { open: s.open.includes(id) ? s.open : [...s.open, id], active: id };
}

/**
 * Closes a tab. Closing is never deleting: the idea stays saved.
 * Closing the active tab moves to its left neighbour; "Chart" is the
 * left neighbour of the first idea tab.
 */
export function closeTab(s: IdeaTabsState, id: string): IdeaTabsState {
  const i = s.open.indexOf(id);
  if (i === -1) return s;
  const open = s.open.filter((x) => x !== id);
  if (s.active !== id) return { open, active: s.active };
  return { open, active: open[i - 1] ?? null };
}

/** Reads saved tabs from untrusted settings: bad ids dropped, duplicates removed, a stale active falls back to "Chart". */
export function parseIdeaTabs(open: unknown, active: unknown): IdeaTabsState {
  const ids = Array.isArray(open) ? [...new Set(open.filter(isIdeaId))] : [];
  return { open: ids, active: isIdeaId(active) && ids.includes(active) ? active : null };
}

// ---- old notes become text boxes ----

/** The newest candle on the idea's chart: all a note needs to find its place. */
export interface LastCandle {
  time: number;
  close: number;
}

/**
 * Moves an idea's old note into a text drawing pinned at the last candle,
 * at its close price, so nothing the trader wrote is lost. The note's words
 * are kept exactly, however long, line breaks and all.
 *
 * Returns null when there is nothing to do (no note) or nothing can be done
 * yet (no candles loaded). Otherwise the idea to save (note emptied, box
 * added) and the box, to add to the chart's drawings. Because the result has
 * an empty note, running it again does nothing: it happens once per idea.
 * A note of only spaces is just cleared. updatedAt is kept, so the ideas list
 * does not reorder for a change the trader did not make.
 */
export function migrateIdeaNote(
  idea: TradeIdea,
  last: LastCandle | null,
  id: string,
): { idea: TradeIdea; added: Drawing[] } | null {
  if (idea.note === "") return null;
  if (idea.note.trim() === "") return { idea: { ...idea, note: "" }, added: [] };
  if (!last || !isNum(last.time) || !isNum(last.close)) return null;
  const box: Drawing = {
    id,
    kind: "text",
    points: [{ time: last.time, price: last.close }],
    style: DEFAULT_STYLE,
    text: { ...DEFAULT_TEXT_LOOK, body: idea.note },
  };
  return { idea: { ...idea, note: "", drawings: [...idea.drawings, box] }, added: [box] };
}
