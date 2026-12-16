import type { ReactNode } from "react";
import type { ToolState } from "../drawings/tools";
import { Kbd } from "./Kbd";

// The bottom bar: every shortcut, always visible. While a shape is being
// placed it says what the next click does instead.

const HINTS: { keys: string[]; label: string }[] = [
  { keys: ["/"], label: "Search" },
  { keys: ["1", "7"], label: "Timeframe" },
  { keys: ["V"], label: "Select" },
  { keys: ["T"], label: "Trendline" },
  { keys: ["H"], label: "Horizontal" },
  { keys: ["R"], label: "Rectangle" },
  { keys: ["L"], label: "Long" },
  { keys: ["S"], label: "Short" },
  { keys: ["N"], label: "Note" },
  { keys: ["C"], label: "Chart type" },
  { keys: ["B"], label: "Volume profile" },
  { keys: ["M"], label: "Market profile" },
  { keys: ["E"], label: "Scripts" },
  { keys: ["Shift+T"], label: "Tape" },
  { keys: ["Del"], label: "Delete" },
  { keys: ["Esc"], label: "Cancel" },
];

const NEXT_STEP: Record<string, string> = {
  trendline: "Trendline: click the start point",
  horizontal: "Horizontal line: click a price",
  rectangle: "Rectangle: click the first corner",
  long: "Long position: click the entry price",
  short: "Short position: click the entry price",
  text: "Note: click where it goes, then type",
};

function contextHint(tools: ToolState): string | null {
  if (tools.textEditId) return "Typing a note: Enter for a new line";
  if (tools.draft) return tools.draft.kind === "trendline" ? "Trendline: click the end point" : "Rectangle: click the opposite corner";
  if (tools.tool !== "select") return NEXT_STEP[tools.tool];
  return null;
}

/** Key steps shown after a shape is drawn, and inside the properties window. */
const SELECTED_KEYS: [string, string][] = [
  ["P", "Properties"],
  ["Del", "Delete"],
  ["Esc", "Done"],
];
const POSITION_KEYS: [string, string][] = [
  ["F", "Flip long/short"],
  ["P", "Properties"],
  ["Del", "Delete"],
  ["Esc", "Done"],
];
const TEXT_KEYS: [string, string][] = [
  ["Enter", "Edit text"],
  ["P", "Properties"],
  ["Del", "Delete"],
  ["Esc", "Done"],
];
const TEXT_EDITING_KEYS: [string, string][] = [
  ["1–6", "Colour"],
  ["W", "Size"],
  ["A", "Arrow"],
  ["E", "Edit text"],
  ["Del", "Delete"],
  ["O", "Done"],
];
const EDITING_KEYS: [string, string][] = [
  ["1–6", "Colour"],
  ["W", "Width"],
  ["D", "Dashed"],
  ["Del", "Delete"],
  ["O", "Done"],
];

export function StatusBar({ tools, right }: { tools: ToolState; right: ReactNode }) {
  const hint = contextHint(tools);
  const selected = tools.drawings.find((d) => d.id === tools.selectedId);
  const isPos = selected?.kind === "long" || selected?.kind === "short";
  const isText = selected?.kind === "text";
  const steps = tools.editing
    ? isText
      ? TEXT_EDITING_KEYS
      : EDITING_KEYS
    : selected
      ? isPos
        ? POSITION_KEYS
        : isText
          ? TEXT_KEYS
          : SELECTED_KEYS
      : null;
  return (
    <footer className="statusbar">
      {hint ? (
        <span className="hint" aria-live="polite">
          {hint}
          <span className="hint-esc">
            <Kbd>Esc</Kbd> {tools.textEditId ? "Finish" : "Cancel"}
          </span>
        </span>
      ) : steps ? (
        <ul className="hints steps" aria-live="polite">
          <li className="hint">
            {tools.editing
              ? "Properties"
              : isPos
                ? "Drag entry, stop or target; drag the box to move"
                : isText
                  ? "Drag to move; double-click to edit the text"
                  : "Drag to move, drag an end to stretch"}
          </li>
          {steps.map(([k, label]) => (
            <li key={k}>
              <Kbd>{k}</Kbd>
              {label}
            </li>
          ))}
        </ul>
      ) : (
        <ul className="hints" aria-label="Keyboard shortcuts">
          {HINTS.map((h) => (
            <li key={h.label}>
              {h.keys.length === 2 ? (
                <>
                  <Kbd>{h.keys[0]}</Kbd>–<Kbd>{h.keys[1]}</Kbd>
                </>
              ) : (
                <Kbd>{h.keys[0]}</Kbd>
              )}
              {h.label}
            </li>
          ))}
        </ul>
      )}
      <span className="spacer" />
      {right}
    </footer>
  );
}
