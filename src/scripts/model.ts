// A saved indicator script, as a file the user owns. Same rules as the
// drawings file: read from untrusted JSON, refuse what we can't trust
// (not JSON, wrong format, newer version), and fall back to defaults for
// small things, so a hand-edited or older file still opens.

import type { IndicatorUse, InputValue, PlotStyle, ScriptFile } from "../indicators/contract";

export const SCRIPT_FORMAT = "teaktree-script";
export const SCRIPT_VERSION = 1;

/**
 * Ids become file names in the desktop app (one file per script), so they are
 * limited to letters, digits, "-" and "_". This keeps "../" and drive letters
 * out of any path the Rust engine builds.
 */
export const SCRIPT_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const isScriptId = (v: unknown): v is string => typeof v === "string" && SCRIPT_ID.test(v);

/** A pane name in IndicatorUse.pane: "price" or a short id. */
export const isPaneName = (v: unknown): v is string => typeof v === "string" && SCRIPT_ID.test(v);

export const UNTITLED = "Untitled script";
const MAX_NAME = 80;

/** What the script list shows: no source, so listing stays cheap. */
export interface ScriptSummary {
  id: string;
  name: string;
  updatedAt: number;
}

export const newScriptId = (): string => crypto.randomUUID();

export function cleanName(v: unknown): string {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, MAX_NAME) : "";
  return s || UNTITLED;
}

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

export function toScriptFile(s: Omit<ScriptFile, "format" | "version">): ScriptFile {
  return {
    format: SCRIPT_FORMAT,
    version: SCRIPT_VERSION,
    id: s.id,
    name: s.name,
    source: s.source,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
  };
}

export type ScriptParseResult = { ok: true; script: ScriptFile } | { ok: false; error: string };

/**
 * Reads a script file from untrusted JSON (disk or an imported file).
 * Refused: not JSON, not a teaktree script, a newer version, a missing or
 * unsafe id, or no source text. Tolerated: a missing name or dates.
 */
export function parseScriptFile(json: string): ScriptParseResult {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: "Not a JSON file." };
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) return { ok: false, error: "Not a script file." };
  const o = data as Record<string, unknown>;
  if (o.format !== SCRIPT_FORMAT) return { ok: false, error: "Not a teaktree script file." };
  if (typeof o.version !== "number" || !Number.isFinite(o.version) || o.version > SCRIPT_VERSION) {
    return { ok: false, error: "This file was made by a newer version of teaktree terminal." };
  }
  if (!isScriptId(o.id)) return { ok: false, error: "The script has no valid id." };
  if (typeof o.source !== "string") return { ok: false, error: "The script has no code." };
  const createdAt = isTime(o.createdAt) ? o.createdAt : 0;
  const updatedAt = isTime(o.updatedAt) ? o.updatedAt : createdAt;
  return {
    ok: true,
    script: toScriptFile({ id: o.id, name: cleanName(o.name), source: o.source, createdAt, updatedAt }),
  };
}

export function scriptFileJson(script: ScriptFile, pretty = false): string {
  return JSON.stringify(toScriptFile(script), null, pretty ? 2 : undefined);
}

/**
 * Indicators placed on a chart, read from untrusted JSON (the settings file
 * for the default chart). Bad entries are dropped one by one, a bad input
 * value drops only that value, a bad pane name drops only the pane (the
 * script then decides where it goes), and a script can be on a chart only once.
 */
export function parseIndicatorUses(v: unknown): IndicatorUse[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: IndicatorUse[] = [];
  for (const item of v) {
    if (typeof item !== "object" || item === null) continue;
    const { scriptId, inputs, visible, pane } = item as Record<string, unknown>;
    if (!isScriptId(scriptId) || seen.has(scriptId)) continue;
    seen.add(scriptId);
    const clean: Record<string, InputValue> = {};
    if (typeof inputs === "object" && inputs !== null && !Array.isArray(inputs)) {
      for (const [k, x] of Object.entries(inputs)) {
        if ((typeof x === "number" && Number.isFinite(x)) || typeof x === "boolean" || typeof x === "string") clean[k] = x;
      }
    }
    const use: IndicatorUse = { scriptId, inputs: clean, visible: typeof visible === "boolean" ? visible : true };
    // No pane, or one we can't read: the script decides, as before phase 5.
    if (isPaneName(pane)) use.pane = pane;
    const styles = parsePlotStyles((item as Record<string, unknown>).styles);
    if (styles) use.styles = styles;
    out.push(use);
  }
  return out;
}

const STYLE_COLORS = ["default", "blue", "green", "red", "amber", "violet"];

/** Line looks per plot id; a bad field drops only that field. undefined when nothing usable is left. */
export function parsePlotStyles(v: unknown): Record<string, PlotStyle> | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const out: Record<string, PlotStyle> = {};
  for (const [id, raw] of Object.entries(v).slice(0, 64)) {
    if (!isScriptId(id) || typeof raw !== "object" || raw === null) continue;
    const { color, width, dashed } = raw as Record<string, unknown>;
    const s: PlotStyle = {};
    if (typeof color === "string" && STYLE_COLORS.includes(color)) s.color = color as PlotStyle["color"];
    if (width === 1 || width === 2 || width === 3) s.width = width;
    if (typeof dashed === "boolean") s.dashed = dashed;
    if (Object.keys(s).length) out[id] = s;
  }
  return Object.keys(out).length ? out : undefined;
}
