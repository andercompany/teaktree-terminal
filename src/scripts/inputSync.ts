// Keeps a script's settings form and its code in step. Changing a field
// rewrites the default in the matching input.number / bool / choice / color
// call, so the code always says what the chart shows. Only plain values are
// rewritten (a number, true/false, a quoted string); a default worked out in
// code (`base * 2`) is left alone and the field still changes the chart.

import type { InputValue } from "../indicators/contract";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const LITERAL = /-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|true|false|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/iy;

/** Is `at` inside a // or /* comment? (A rough scan; strings with comment marks are rare in scripts.) */
function inComment(src: string, at: number): boolean {
  const lineStart = src.lastIndexOf("\n", at - 1) + 1;
  if (src.slice(lineStart, at).includes("//")) return true;
  const open = src.lastIndexOf("/*", at);
  if (open === -1) return false;
  const close = src.indexOf("*/", open);
  return close === -1 || close >= at;
}

/** Where the default of input `id` is written in the code, if it is a plain value. */
export function findInputDefault(src: string, id: string): { from: number; to: number; text: string } | null {
  const call = new RegExp(`input\\s*\\.\\s*(?:number|bool|choice|color)\\s*\\(\\s*(["'])${escapeRe(id)}\\1\\s*,\\s*`, "g");
  for (let m = call.exec(src); m; m = call.exec(src)) {
    if (inComment(src, m.index)) continue;
    const from = m.index + m[0].length;
    LITERAL.lastIndex = from;
    const lit = LITERAL.exec(src);
    if (!lit) return null;
    const to = from + lit[0].length;
    // A literal followed by more of an expression (`20 * 2`) is not the whole default.
    if (!/^\s*[,)]/.test(src.slice(to, to + 40))) return null;
    return { from, to, text: lit[0] };
  }
  return null;
}

function literal(value: InputValue, old: string): string {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (old.startsWith("'")) return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
  return JSON.stringify(value);
}

/**
 * The code with input `id`'s default set to `value`: the new text, the old
 * value's place (from–oldTo) and the new value's (from–to, to highlight it).
 * null: nothing to change, or the default is not a plain value the field can rewrite.
 */
export function setInputDefault(
  src: string,
  id: string,
  value: InputValue,
): { source: string; text: string; from: number; oldTo: number; to: number } | null {
  const at = findInputDefault(src, id);
  if (!at) return null;
  const text = literal(value, at.text);
  if (text === at.text) return null;
  return { source: src.slice(0, at.from) + text + src.slice(at.to), text, from: at.from, oldTo: at.to, to: at.from + text.length };
}
