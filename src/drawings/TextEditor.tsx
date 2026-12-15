import { useEffect, useLayoutEffect, useRef, type Dispatch } from "react";
import type { TextBoxLayout } from "../chart/textBox";
import { TEXT_PAD_X, TEXT_PAD_Y } from "../chart/textBox";
import type { Drawing } from "./model";
import type { ToolEvent } from "./tools";

// The box you type a note in. It sits exactly over the note on the chart
// (same place, font and padding), so typing looks like writing on the chart.
// Every keystroke goes to the reducer, so the note is never only in here.
// Esc, Ctrl+Enter or a click anywhere else finishes; Enter is a new line.
// Mount it next to the chart element (like the properties window), not
// inside it, so its clicks never reach the drawing tools.

interface Props {
  drawing: Drawing;
  /** From DrawingsLayer.textBox(drawing). */
  box: TextBoxLayout;
  /** The note's colour as a CSS colour (the theme's palette entry). */
  color: string;
  dispatch: Dispatch<ToolEvent>;
}

/** Tallest the box grows while typing before it scrolls, in pixels. */
const MAX_HEIGHT = 360;

export function TextEditor({ drawing, box, color, dispatch }: Props) {
  const ref = useRef<HTMLTextAreaElement>(null);
  /** Blur only counts once the box has had focus; see the focus effect. */
  const focused = useRef(false);
  const body = drawing.text?.body ?? "";

  // Focus after the click that placed the note has finished: that click's own
  // focus change would otherwise blur the box at once and remove the new note.
  useEffect(() => {
    focused.current = false;
    const t = setTimeout(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
      focused.current = true;
    }, 0);
    return () => clearTimeout(t);
  }, [drawing.id]);

  // Grow with the text.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    // scrollHeight leaves out the border; add it back, or a scrollbar appears.
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(Math.max(el.scrollHeight + border, box.h), MAX_HEIGHT)}px`;
  }, [body, box.h, box.fontPx]);

  const done = () => dispatch({ type: "textDone" });

  return (
    <textarea
      ref={ref}
      className="text-editor"
      aria-label="Note text. Esc or click outside to finish."
      placeholder="Type a note"
      spellCheck
      value={body}
      rows={1}
      onChange={(e) => dispatch({ type: "typeText", body: e.target.value })}
      onBlur={() => focused.current && done()}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          done();
        }
      }}
      style={{
        position: "absolute",
        zIndex: 5,
        left: box.x,
        top: box.y,
        // A little wider than the drawn box, so the next letter never wraps before the box grows.
        width: box.w + box.fontPx * 2,
        minWidth: 160,
        margin: 0,
        padding: `${TEXT_PAD_Y}px ${TEXT_PAD_X}px`,
        boxSizing: "border-box",
        font: `${box.fontPx}px/${box.lineHeightPx}px 'Instrument Sans', system-ui, sans-serif`,
        color,
        caretColor: color,
        background: "var(--background)",
        border: `2px solid ${color}`,
        borderRadius: 0,
        outline: "none",
        resize: "none",
        overflowY: "auto",
        whiteSpace: "pre-wrap",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
      }}
    />
  );
}
