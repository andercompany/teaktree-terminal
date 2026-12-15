import type { Dispatch } from "react";
import { DRAWING_COLORS, LINE_WIDTHS, TEXT_SIZES, type Drawing, type DrawingKind, type TextSize } from "../drawings/model";
import type { ToolEvent } from "../drawings/tools";
import type { Theme } from "../theme";
import { THEMES, drawingPalette } from "../theme";
import { Kbd } from "./Kbd";

const KIND_LABEL: Record<DrawingKind, string> = {
  trendline: "Trendline",
  horizontal: "Horizontal line",
  rectangle: "Rectangle",
  long: "Long position",
  short: "Short position",
  text: "Text note",
};

const SIZE_LABEL: Record<TextSize, string> = { small: "S", medium: "M", large: "L" };

interface Props {
  drawing: Drawing;
  theme: Theme;
  /** Where to show it, in pixels inside the chart. */
  at: { x: number; y: number };
  dispatch: Dispatch<ToolEvent>;
}

/** The small window P opens. Every control has its key; mouse works too. */
export function PropertiesPanel({ drawing, theme, at, dispatch }: Props) {
  const palette = drawingPalette(THEMES[theme]);
  const { style } = drawing;
  return (
    <div
      className="props"
      role="dialog"
      aria-label={`${KIND_LABEL[drawing.kind]} properties`}
      style={{ left: at.x, top: at.y }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="props-header">
        <h2>{KIND_LABEL[drawing.kind]}</h2>
        <button className="close" aria-label="Done" onClick={() => dispatch({ type: "done" })}>
          ×
        </button>
      </div>
      <div className="props-row">
        <span className="props-label">Colour</span>
        <div className="swatches">
          {DRAWING_COLORS.map((c, i) => (
            <button
              key={c}
              className={`swatch ${style.color === c ? "on" : ""}`}
              aria-label={`${c} colour, key ${i + 1}`}
              aria-pressed={style.color === c}
              onClick={() => dispatch({ type: "style", patch: { color: c } })}
            >
              <i style={{ background: palette[c] }} />
              <span>{i + 1}</span>
            </button>
          ))}
        </div>
      </div>
      {drawing.kind === "text" && drawing.text ? (
        <>
          <div className="props-row">
            <span className="props-label">
              <Kbd>W</Kbd> Size
            </span>
            <div className="seg">
              {TEXT_SIZES.map((size) => (
                <button
                  key={size}
                  className={drawing.text!.size === size ? "on" : ""}
                  aria-pressed={drawing.text!.size === size}
                  aria-label={`${size} text`}
                  onClick={() => dispatch({ type: "textLook", patch: { size } })}
                >
                  {SIZE_LABEL[size]}
                </button>
              ))}
            </div>
          </div>
          <div className="props-row">
            <span className="props-label">
              <Kbd>A</Kbd> Arrow
            </span>
            <div className="seg">
              {[false, true].map((pointer) => (
                <button
                  key={String(pointer)}
                  className={drawing.text!.pointer === pointer ? "on" : ""}
                  aria-pressed={drawing.text!.pointer === pointer}
                  onClick={() => dispatch({ type: "textLook", patch: { pointer } })}
                >
                  {pointer ? "On" : "Off"}
                </button>
              ))}
            </div>
          </div>
          <div className="props-row">
            <span className="props-label">
              <Kbd>E</Kbd> Text
            </span>
            <button className="chip" onClick={() => dispatch({ type: "editText", id: drawing.id })}>
              Edit text
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="props-row">
            <span className="props-label">
              <Kbd>W</Kbd> Width
            </span>
            <div className="seg">
              {LINE_WIDTHS.map((w) => (
                <button
                  key={w}
                  className={style.width === w ? "on" : ""}
                  aria-pressed={style.width === w}
                  onClick={() => dispatch({ type: "style", patch: { width: w } })}
                >
                  <i style={{ height: w }} />
                </button>
              ))}
            </div>
          </div>
          <div className="props-row">
            <span className="props-label">
              <Kbd>D</Kbd> Line
            </span>
            <div className="seg">
              {[false, true].map((dashed) => (
                <button
                  key={String(dashed)}
                  className={style.dashed === dashed ? "on" : ""}
                  aria-pressed={style.dashed === dashed}
                  onClick={() => dispatch({ type: "style", patch: { dashed } })}
                >
                  {dashed ? "Dashed" : "Solid"}
                </button>
              ))}
            </div>
          </div>
        </>
      )}
      <div className="props-footer">
        <button className="chip" onClick={() => dispatch({ type: "deleteSelected" })}>
          <Kbd>Del</Kbd> Delete
        </button>
        <button className="chip accent" onClick={() => dispatch({ type: "done" })}>
          <Kbd>O</Kbd> Done
        </button>
      </div>
    </div>
  );
}
