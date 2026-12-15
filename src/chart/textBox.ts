// Where a note box (text drawing) sits on screen and how its words wrap.
// Pure: text width comes from a `measure` function, so tests can pass a
// fake one and the layer passes the canvas's measureText. The layer paints
// with this, hit-tests with this, and the text editor is placed with this,
// so all three always agree.

import type { TextSize } from "../drawings/model";
import type { Px } from "./coords";

export const TEXT_FONT_PX: Record<TextSize, number> = { small: 11, medium: 13, large: 16 };
/** Widest a box gets before words wrap, in pixels. */
export const TEXT_MAX_WIDTH: Record<TextSize, number> = { small: 220, medium: 280, large: 360 };
/** Lines shown on the chart; a longer note ends in "…" (its full text is kept and opens on double-click). */
export const TEXT_MAX_LINES = 16;
export const TEXT_PAD_X = 8;
export const TEXT_PAD_Y = 6;
export const TEXT_LINE_HEIGHT = 1.35;
/** With the arrow on, the box's bottom-left corner sits this far up and right of the pinned spot. */
export const POINTER_OFFSET = 18;
/** An empty box (while typing the first letter) is this wide. */
const EMPTY_WIDTH = 120;

export const textFont = (size: TextSize) => `${TEXT_FONT_PX[size]}px 'Instrument Sans', system-ui, sans-serif`;

/**
 * Splits a note into screen lines no wider than maxWidth. Line breaks the
 * user typed are kept; long lines wrap between words; a word too long for a
 * line is broken between letters.
 */
export function wrapText(body: string, maxWidth: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const para of body.split(/\r?\n/)) {
    const words = para.split(/(\s+)/).filter((w) => w !== "");
    let line = "";
    for (const w of words) {
      if (measure(line + w) <= maxWidth) {
        line += w;
        continue;
      }
      const space = /^\s+$/.test(w);
      if (line.trim() !== "" || space) {
        out.push(line.trimEnd());
        line = "";
      }
      if (space) continue; // a space at a wrap is not carried to the next line
      if (measure(w) <= maxWidth) {
        line = w;
        continue;
      }
      line = "";
      // A word wider than a whole line: break it between letters.
      for (const ch of w) {
        if (line !== "" && measure(line + ch) > maxWidth) {
          out.push(line);
          line = "";
        }
        line += ch;
      }
    }
    out.push(line.trimEnd());
  }
  return out;
}

export interface TextBoxLayout {
  /** The box, in pixels inside the chart. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** The lines shown (cut to TEXT_MAX_LINES, the last ending in "…" if cut). */
  lines: string[];
  fontPx: number;
  lineHeightPx: number;
  /** The pinned spot: where the arrow points, or the box's top-left corner without the arrow. */
  anchor: Px;
  pointer: boolean;
  /** The box sits to the LEFT of the pinned spot, because it would not fit on the right. */
  flipped: boolean;
}

/**
 * The box for a note pinned at `anchor`. Without the arrow the box's top-left
 * corner is the pinned spot; with it, the box floats up and to the right and
 * the arrow points back at the spot. If the box would run past the right edge
 * of the pane (`paneWidth`, e.g. a note on the newest candle), it goes on the
 * left of the spot instead, mirrored.
 */
export function layoutTextBox(
  body: string,
  size: TextSize,
  pointer: boolean,
  anchor: Px,
  measure: (s: string) => number,
  paneWidth = Infinity,
): TextBoxLayout {
  const fontPx = TEXT_FONT_PX[size];
  const lineHeightPx = Math.round(fontPx * TEXT_LINE_HEIGHT);
  let lines = wrapText(body, TEXT_MAX_WIDTH[size], measure);
  if (lines.length > TEXT_MAX_LINES) {
    lines = lines.slice(0, TEXT_MAX_LINES);
    lines[TEXT_MAX_LINES - 1] = lines[TEXT_MAX_LINES - 1].replace(/\s*$/, "") + " …";
  }
  const textW = body === "" ? EMPTY_WIDTH : Math.max(...lines.map(measure), 0);
  const w = Math.ceil(textW) + TEXT_PAD_X * 2;
  const h = lines.length * lineHeightPx + TEXT_PAD_Y * 2;
  const gap = pointer ? POINTER_OFFSET : 0;
  const flipped = anchor.x + gap + w > paneWidth && anchor.x - gap - w >= 0;
  const x = flipped ? anchor.x - gap - w : anchor.x + gap;
  const y = pointer ? anchor.y - POINTER_OFFSET - h : anchor.y;
  return { x, y, w, h, lines, fontPx, lineHeightPx, anchor, pointer, flipped };
}

/** True when (px, py) is on the box, or within `tolerance` pixels of it, or on the arrow's tip. */
export function hitTextBox(box: TextBoxLayout, px: number, py: number, tolerance: number): boolean {
  const inBox =
    px >= box.x - tolerance && px <= box.x + box.w + tolerance && py >= box.y - tolerance && py <= box.y + box.h + tolerance;
  if (inBox) return true;
  return box.pointer && Math.hypot(px - box.anchor.x, py - box.anchor.y) <= tolerance;
}
