// The drawing-tool logic as a pure reducer: clicks and keys in, drawings out.
// The chart layer turns pixels into Points and hit results; nothing here knows
// about pixels or the chart library.
//
// The fast flow: R → click → click draws a rectangle and selects it.
// P opens its properties: 1–6 colour, W width, D dashed.
// O, Enter, Esc or any click closes them, and the drawing is done.
//
// L or S → one click places a long or short position tool at that price,
// with a default stop and target to drag into place. F flips it.
//
// N → one click places a note box (a text drawing) and opens it for typing.
// Esc or a click outside finishes; an empty note is removed. Enter or a
// double-click on a selected note types in it again.

import {
  DEFAULT_STYLE,
  DEFAULT_TEXT_LOOK,
  DRAWING_COLORS,
  TEXT_SIZES,
  isPosition,
  positionSidesOk,
  LINE_WIDTHS,
  type Drawing,
  type DrawingKind,
  type DrawingStyle,
  type Point,
  type TextLook,
} from "./model";
import { defaultPosition } from "./positions";

export type Tool = "select" | DrawingKind;

/** What the pointer is over: a drawing, and which handle (null = the body). */
export type Hit = { id: string; handle: number | null } | null;

export interface ToolState {
  /** The symbol these drawings belong to. Saving uses it, so switching symbols never mixes files. */
  symbol: string | null;
  tool: Tool;
  drawings: Drawing[];
  selectedId: string | null;
  /** A trendline or rectangle after its first click, following the pointer. */
  draft: Drawing | null;
  drag: { id: string; handle: number | null; start: Point; original: Point[] } | null;
  /** The properties window is open for the selected drawing. */
  editing: boolean;
  /** New drawings start with the last style used, so a colour is set once, not per shape. */
  lastStyle: DrawingStyle;
  /** The text drawing being typed in (its text box is open), or null. */
  textEditId: string | null;
  /** New note boxes start with the last size and arrow used. */
  lastText: TextLook;
}

export type ToolEvent =
  | { type: "load"; symbol: string; drawings: Drawing[] }
  | { type: "tool"; tool: Tool }
  /** barSeconds: the chart's bar length, so a new position tool spans a sensible width. */
  | { type: "down"; point: Point; hit: Hit; barSeconds?: number }
  | { type: "move"; point: Point }
  | { type: "up" }
  | { type: "key"; key: string }
  | { type: "style"; patch: Partial<DrawingStyle> }
  | { type: "openProperties" }
  | { type: "done" }
  | { type: "deleteSelected" }
  /** The words in the open text box, on every keystroke. */
  | { type: "typeText"; body: string }
  /** Closes the text box (Esc, click outside). An empty note is removed. */
  | { type: "textDone" }
  /** Opens the text box of a note (double-click, Enter); without id, the selected one. */
  | { type: "editText"; id?: string }
  | { type: "textLook"; patch: Partial<TextLook> }
  /** Adds drawings made outside the tools (an old idea note becoming a box). Ids already present are skipped. */
  | { type: "add"; drawings: Drawing[] };

export const initialToolState: ToolState = {
  symbol: null,
  tool: "select",
  drawings: [],
  selectedId: null,
  draft: null,
  drag: null,
  editing: false,
  lastStyle: DEFAULT_STYLE,
  textEditId: null,
  lastText: DEFAULT_TEXT_LOOK,
};

export const TOOL_KEYS: Record<string, Tool> = {
  v: "select",
  t: "trendline",
  h: "horizontal",
  r: "rectangle",
  l: "long",
  s: "short",
  n: "text",
};

const samePoint = (a: Point, b: Point) => a.time === b.time && a.price === b.price;

/**
 * Moves one handle of a position tool. 0 = entry (start time + entry price);
 * 1 = stop, 2 = target (both also set the end time, which they share).
 * A price that would put the stop or target on the wrong side of the entry
 * is refused; the time part of the drag still applies.
 */
function movePositionHandle(d: Drawing, original: Point[], handle: number, point: Point): Point[] {
  const kind = d.kind as "long" | "short";
  const [entry, stop, target] = original;
  const end = stop.time;
  let next: Point[];
  if (handle === 0) {
    next = [{ time: Math.min(point.time, end), price: point.price }, stop, target];
  } else {
    const t = Math.max(point.time, entry.time);
    next = [entry, { time: t, price: stop.price }, { time: t, price: target.price }];
    next[handle] = { time: t, price: point.price };
  }
  if (positionSidesOk(kind, next)) return next;
  // Keep the old price of the dragged handle, take the new time.
  const kept = next.map((p, i) => (i === handle ? { ...p, price: original[i].price } : p));
  return kept;
}

/** Long ↔ short, mirroring stop and target around the entry so the distances stay. */
function flip(d: Drawing): Drawing {
  const [entry, stop, target] = d.points;
  return {
    ...d,
    kind: d.kind === "long" ? "short" : "long",
    points: [
      entry,
      { ...stop, price: 2 * entry.price - stop.price },
      { ...target, price: 2 * entry.price - target.price },
    ],
  };
}

export const selectedDrawing = (s: ToolState) => s.drawings.find((d) => d.id === s.selectedId) ?? null;

/** The note whose text box is open, or null. */
export const textBeingEdited = (s: ToolState) =>
  s.textEditId ? (s.drawings.find((d) => d.id === s.textEditId && d.kind === "text") ?? null) : null;

/** Closes the open text box. A note left empty (or only spaces) is removed. */
function finishText(state: ToolState): ToolState {
  if (!state.textEditId) return state;
  const d = textBeingEdited(state);
  if (d && d.text && d.text.body.trim() === "") {
    return {
      ...state,
      textEditId: null,
      drawings: state.drawings.filter((x) => x.id !== d.id),
      selectedId: state.selectedId === d.id ? null : state.selectedId,
    };
  }
  return { ...state, textEditId: null };
}

/** Keys inside the properties window. Anything else closes it and acts as usual. */
function propertiesKey(state: ToolState, key: string, newId: () => string): ToolState {
  const d = selectedDrawing(state);
  if (!d) return { ...state, editing: false };
  const k = key.toLowerCase();
  const n = Number(key);
  if (/^[1-6]$/.test(key)) return toolReducer(state, { type: "style", patch: { color: DRAWING_COLORS[n - 1] } }, newId);
  if (d.kind === "text" && d.text) {
    // A note has a size and an arrow instead of a line width and dashes.
    if (k === "w") {
      const size = TEXT_SIZES[(TEXT_SIZES.indexOf(d.text.size) + 1) % TEXT_SIZES.length];
      return toolReducer(state, { type: "textLook", patch: { size } }, newId);
    }
    if (k === "a") return toolReducer(state, { type: "textLook", patch: { pointer: !d.text.pointer } }, newId);
    if (k === "e") return toolReducer({ ...state, editing: false }, { type: "editText", id: d.id }, newId);
    if (k === "d") return state;
  }
  if (k === "w") {
    const next = LINE_WIDTHS[(LINE_WIDTHS.indexOf(d.style.width) + 1) % LINE_WIDTHS.length];
    return toolReducer(state, { type: "style", patch: { width: next } }, newId);
  }
  if (k === "d") return toolReducer(state, { type: "style", patch: { dashed: !d.style.dashed } }, newId);
  if (k === "o" || k === "p" || key === "Enter" || key === "Escape") return toolReducer(state, { type: "done" }, newId);
  return toolReducer({ ...state, editing: false }, { type: "key", key }, newId);
}

export function toolReducer(
  state: ToolState,
  event: ToolEvent,
  newId: () => string = () => crypto.randomUUID(),
): ToolState {
  switch (event.type) {
    case "load":
      return {
        ...initialToolState,
        lastStyle: state.lastStyle,
        lastText: state.lastText,
        symbol: event.symbol,
        drawings: event.drawings,
      };

    case "tool":
      state = finishText(state);
      return {
        ...state,
        tool: event.tool,
        draft: null,
        drag: null,
        editing: false,
        selectedId: event.tool === "select" ? state.selectedId : null,
      };

    case "down": {
      const { point } = event;
      state = finishText({ ...state, editing: false }); // any click completes the properties step and the text box
      if (state.tool === "text") {
        const d: Drawing = {
          id: newId(),
          kind: "text",
          points: [point],
          style: state.lastStyle,
          text: { ...state.lastText, body: "" },
        };
        return { ...state, tool: "select", drawings: [...state.drawings, d], selectedId: d.id, textEditId: d.id };
      }
      if (state.tool === "horizontal") {
        const d: Drawing = { id: newId(), kind: "horizontal", points: [point], style: state.lastStyle };
        return { ...state, tool: "select", drawings: [...state.drawings, d], selectedId: d.id };
      }
      if (state.tool === "long" || state.tool === "short") {
        const points = defaultPosition(state.tool, point, event.barSeconds ?? 3600);
        const d: Drawing = { id: newId(), kind: state.tool, points, style: state.lastStyle };
        return { ...state, tool: "select", drawings: [...state.drawings, d], selectedId: d.id };
      }
      if (state.tool === "trendline" || state.tool === "rectangle") {
        if (!state.draft) {
          return { ...state, draft: { id: newId(), kind: state.tool, points: [point, point], style: state.lastStyle } };
        }
        // Second click on the first point: not a shape yet, keep waiting.
        if (samePoint(state.draft.points[0], point)) return state;
        const d: Drawing = { ...state.draft, points: [state.draft.points[0], point] };
        return { ...state, tool: "select", draft: null, drawings: [...state.drawings, d], selectedId: d.id };
      }
      // Select tool.
      if (!event.hit) return { ...state, selectedId: null };
      const target = state.drawings.find((d) => d.id === event.hit!.id);
      if (!target) return { ...state, selectedId: null };
      return {
        ...state,
        selectedId: target.id,
        drag: { id: target.id, handle: event.hit.handle, start: point, original: target.points },
      };
    }

    case "move": {
      const { point } = event;
      if (state.draft) {
        return { ...state, draft: { ...state.draft, points: [state.draft.points[0], point] } };
      }
      if (!state.drag) return state;
      const { id, handle, start, original } = state.drag;
      const dragged = state.drawings.find((d) => d.id === id);
      const points =
        handle !== null && dragged && isPosition(dragged.kind)
          ? movePositionHandle(dragged, original, handle, point)
          : handle !== null
          ? original.map((p, i) => (i === handle ? point : p))
          : original.map((p) => ({
              time: p.time + (point.time - start.time),
              price: p.price + (point.price - start.price),
            }));
      return { ...state, drawings: state.drawings.map((d) => (d.id === id ? { ...d, points } : d)) };
    }

    case "up":
      return state.drag ? { ...state, drag: null } : state;

    case "key": {
      const key = event.key;
      // The text box takes its own keys; one that still arrives here can only finish it.
      if (state.textEditId) return key === "Escape" ? finishText(state) : state;
      if (state.editing) return propertiesKey(state, key, newId);
      if (key === "Escape") {
        if (state.draft || state.tool !== "select") return { ...state, tool: "select", draft: null };
        return { ...state, selectedId: null };
      }
      if (key === "Delete" || key === "Backspace") return toolReducer(state, { type: "deleteSelected" }, newId);
      if (key === "Enter" && selectedDrawing(state)?.kind === "text") return toolReducer(state, { type: "editText" }, newId);
      if (key.toLowerCase() === "p") return toolReducer(state, { type: "openProperties" }, newId);
      if (key.toLowerCase() === "f") {
        const d = selectedDrawing(state);
        if (!d || !isPosition(d.kind)) return state;
        return { ...state, drawings: state.drawings.map((x) => (x.id === d.id ? flip(x) : x)) };
      }
      const tool = TOOL_KEYS[key.toLowerCase()];
      return tool ? toolReducer(state, { type: "tool", tool }, newId) : state;
    }

    case "openProperties":
      return state.selectedId && !state.draft ? { ...state, editing: true, tool: "select" } : state;

    case "style": {
      const d = selectedDrawing(state);
      if (!d) return state;
      const style = { ...d.style, ...event.patch };
      return {
        ...state,
        lastStyle: style,
        drawings: state.drawings.map((x) => (x.id === d.id ? { ...x, style } : x)),
      };
    }

    case "done":
      return { ...state, editing: false, selectedId: null };

    case "deleteSelected":
      if (!state.selectedId) return state;
      return {
        ...state,
        drawings: state.drawings.filter((d) => d.id !== state.selectedId),
        selectedId: null,
        drag: null,
        editing: false,
        textEditId: state.textEditId === state.selectedId ? null : state.textEditId,
      };

    case "typeText": {
      const d = textBeingEdited(state);
      if (!d || !d.text) return state;
      const text = { ...d.text, body: event.body };
      return { ...state, drawings: state.drawings.map((x) => (x.id === d.id ? { ...x, text } : x)) };
    }

    case "textDone":
      return finishText(state);

    case "editText": {
      const id = event.id ?? state.selectedId;
      const d = state.drawings.find((x) => x.id === id);
      if (!d || d.kind !== "text") return state;
      if (state.textEditId === d.id) return state;
      state = finishText(state);
      return { ...state, tool: "select", draft: null, drag: null, editing: false, selectedId: d.id, textEditId: d.id };
    }

    case "textLook": {
      const d = selectedDrawing(state);
      if (!d || !d.text) return state;
      const text = { ...d.text, ...event.patch };
      return {
        ...state,
        lastText: { size: text.size, pointer: text.pointer },
        drawings: state.drawings.map((x) => (x.id === d.id ? { ...x, text } : x)),
      };
    }

    case "add": {
      const have = new Set(state.drawings.map((d) => d.id));
      const fresh = event.drawings.filter((d) => !have.has(d.id));
      return fresh.length ? { ...state, drawings: [...state.drawings, ...fresh] } : state;
    }
  }
}
