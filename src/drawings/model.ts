// Drawings are stored as time + price points, never as pixels or chart-library
// objects, so they survive zoom, timeframe changes and a future chart library swap.

export type DrawingKind = "trendline" | "horizontal" | "rectangle" | "long" | "short" | "text";
export const DRAWING_KINDS: DrawingKind[] = ["trendline", "horizontal", "rectangle", "long", "short", "text"];

export type PositionKind = "long" | "short";
export const isPosition = (k: DrawingKind): k is PositionKind => k === "long" || k === "short";

/** A point on the chart: unix time in seconds and a price. */
export interface Point {
  time: number;
  price: number;
}

/** Colours are names, not hex, so each looks right in both dark and light mode. */
export const DRAWING_COLORS = ["default", "blue", "green", "red", "amber", "violet"] as const;
export type DrawingColor = (typeof DRAWING_COLORS)[number];
export const LINE_WIDTHS = [1, 2, 3] as const;
export type LineWidth = (typeof LINE_WIDTHS)[number];

export interface DrawingStyle {
  color: DrawingColor;
  width: LineWidth;
  dashed: boolean;
}

export const DEFAULT_STYLE: DrawingStyle = { color: "default", width: 2, dashed: false };

/** Text size of a note box. */
export const TEXT_SIZES = ["small", "medium", "large"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/** How a note box looks, apart from its colour (which is the drawing colour). */
export interface TextLook {
  size: TextSize;
  /** A small arrow from the box to the exact candle and price it is pinned to. */
  pointer: boolean;
}

export const DEFAULT_TEXT_LOOK: TextLook = { size: "medium", pointer: false };

/** The words of a note box plus its look. Only text drawings have one. */
export interface TextNote extends TextLook {
  /** Plain text; line breaks kept. Never cut, however long. */
  body: string;
}

export interface Drawing {
  id: string;
  kind: DrawingKind;
  /**
   * horizontal: 1 point. trendline and rectangle: 2 points.
   * long and short: 3 points, [entry, stop, target]. The entry's time is when
   * the trade starts; stop and target share one time, when the idea ends.
   * text: 1 point, the candle time and price the note is pinned to.
   */
  points: Point[];
  style: DrawingStyle;
  /** Text drawings only. */
  text?: TextNote;
}

export const POINTS_PER_KIND: Record<DrawingKind, number> = {
  trendline: 2,
  horizontal: 1,
  rectangle: 2,
  long: 3,
  short: 3,
  text: 1,
};

/** A long needs stop < entry < target; a short the reverse. */
export function positionSidesOk(kind: PositionKind, [entry, stop, target]: Point[]): boolean {
  return kind === "long"
    ? stop.price < entry.price && entry.price < target.price
    : target.price < entry.price && entry.price < stop.price;
}

export const DRAWINGS_FORMAT = "teaktree-drawings";
/**
 * 2 added the long and short position tools; 3 added text (note) boxes.
 * Version-1 and version-2 files still open.
 */
export const DRAWINGS_VERSION = 3;

/** The file a user owns: one per symbol. */
export interface DrawingsFile {
  format: typeof DRAWINGS_FORMAT;
  version: number;
  symbol: string;
  drawings: Drawing[];
}

export function toDrawingsFile(symbol: string, drawings: Drawing[]): DrawingsFile {
  return { format: DRAWINGS_FORMAT, version: DRAWINGS_VERSION, symbol, drawings };
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

function parsePoint(v: unknown): Point | null {
  if (typeof v !== "object" || v === null) return null;
  const { time, price } = v as Record<string, unknown>;
  return isNum(time) && isNum(price) ? { time, price } : null;
}

/** Missing or unknown style values fall back to the default, so older files still open. */
function parseStyle(v: unknown): DrawingStyle {
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  return {
    color: DRAWING_COLORS.includes(o.color as DrawingColor) ? (o.color as DrawingColor) : DEFAULT_STYLE.color,
    width: LINE_WIDTHS.includes(o.width as LineWidth) ? (o.width as LineWidth) : DEFAULT_STYLE.width,
    dashed: typeof o.dashed === "boolean" ? o.dashed : DEFAULT_STYLE.dashed,
  };
}

/** A text drawing without a readable body is dropped; a bad size or arrow falls back to the default. */
function parseTextNote(v: unknown): TextNote | null {
  if (typeof v !== "object" || v === null) return null;
  const o = v as Record<string, unknown>;
  if (typeof o.body !== "string") return null;
  return {
    body: o.body,
    size: TEXT_SIZES.includes(o.size as TextSize) ? (o.size as TextSize) : DEFAULT_TEXT_LOOK.size,
    pointer: typeof o.pointer === "boolean" ? o.pointer : DEFAULT_TEXT_LOOK.pointer,
  };
}

export function parseDrawing(v: unknown): Drawing | null {
  if (typeof v !== "object" || v === null) return null;
  const { id, kind, points, style, text } = v as Record<string, unknown>;
  if (typeof id !== "string" || id === "") return null;
  if (!DRAWING_KINDS.includes(kind as DrawingKind)) return null;
  const k = kind as DrawingKind;
  if (!Array.isArray(points) || points.length !== POINTS_PER_KIND[k]) return null;
  const parsed = points.map(parsePoint);
  if (parsed.some((p) => p === null)) return null;
  const pts = parsed as Point[];
  if (isPosition(k)) {
    if (!positionSidesOk(k, pts) || pts[1].time !== pts[2].time || pts[1].time < pts[0].time) return null;
  }
  if (k === "text") {
    const note = parseTextNote(text);
    return note ? { id, kind: k, points: pts, style: parseStyle(style), text: note } : null;
  }
  return { id, kind: k, points: pts, style: parseStyle(style) };
}

export type ParseResult =
  | { ok: true; file: DrawingsFile; skipped: number }
  | { ok: false; error: string };

/**
 * Reads a drawings file from untrusted JSON (disk or an imported file).
 * Unknown or broken drawings are skipped, not fatal, so one bad entry
 * never loses the rest.
 */
export function parseDrawingsFile(json: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: "Not a JSON file." };
  }
  if (typeof data !== "object" || data === null) return { ok: false, error: "Not a drawings file." };
  const { format, version, symbol, drawings } = data as Record<string, unknown>;
  if (format !== DRAWINGS_FORMAT) return { ok: false, error: "Not a teaktree drawings file." };
  if (!isNum(version) || version > DRAWINGS_VERSION) {
    return { ok: false, error: "This file was made by a newer version of teaktree terminal." };
  }
  if (typeof symbol !== "string" || symbol === "") return { ok: false, error: "The file has no symbol." };
  if (!Array.isArray(drawings)) return { ok: false, error: "The file has no drawings list." };
  const good = drawings.map(parseDrawing).filter((d): d is Drawing => d !== null);
  return {
    ok: true,
    file: toDrawingsFile(symbol, good),
    skipped: drawings.length - good.length,
  };
}
