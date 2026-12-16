// The window the legend's gear opens: colour, width and solid/dashed for each
// line of one indicator. It works like the drawing properties window (P):
// keys 1–6 pick a colour, W steps the width, D switches solid/dashed, and with
// more than one line ↑/↓ pick which line the keys change. Esc, Enter or O close.
// Changes apply at once and are saved with the chart or idea (IndicatorUse.styles).

import { useEffect, useRef, useState } from "react";
import type { PlotStyle } from "../indicators/contract";
import { DRAWING_COLORS, LINE_WIDTHS } from "../drawings/model";
import { drawingPalette, THEMES, type Theme } from "../theme";
import { Kbd } from "../components/Kbd";
import type { LegendEntry } from "./IndicatorLayer";
import { plotWidth } from "./indicatorData";

interface Props {
  entry: LegendEntry;
  styles: Record<string, PlotStyle>;
  theme: Theme;
  /** Left edge, and either the top (opens down) or the bottom (opens up), in px inside the chart. */
  at: { x: number; top?: number; bottom?: number };
  onChange: (plotId: string, patch: PlotStyle) => void;
  /** Opens the script editor on this indicator (its settings and code). */
  onCode?: () => void;
  onClose: () => void;
}

export function IndicatorStyle({ entry, styles, theme, at, onChange, onCode, onClose }: Props) {
  const palette = drawingPalette(THEMES[theme]);
  const [pick, setPick] = useState(0);
  const plots = entry.plots;
  const current = plots[Math.min(pick, plots.length - 1)];

  // Keys reach this window before the app's shortcuts (capture phase), so 1–6 never change the timeframe.
  const latest = useRef({ current, styles, plots, onChange, onClose });
  latest.current = { current, styles, plots, onChange, onClose };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.ctrlKey || e.metaKey || e.altKey || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
      const { current: p, styles: st, plots: ps, onChange: change, onClose: close } = latest.current;
      const k = e.key.toLowerCase();
      const s = p ? (st[p.id] ?? {}) : {};
      let handled = true;
      if (k === "escape" || k === "enter" || k === "o") close();
      else if (p && /^[1-6]$/.test(k)) change(p.id, { color: DRAWING_COLORS[Number(k) - 1] });
      else if (p && k === "w" && p.kind === "line") {
        const w = plotWidth(s);
        change(p.id, { width: LINE_WIDTHS[(LINE_WIDTHS.indexOf(w) + 1) % LINE_WIDTHS.length] });
      } else if (p && k === "d" && p.kind === "line") change(p.id, { dashed: !s.dashed });
      else if (k === "arrowdown" && ps.length > 1) setPick((i) => Math.min(ps.length - 1, i + 1));
      else if (k === "arrowup" && ps.length > 1) setPick((i) => Math.max(0, i - 1));
      // Other letters stop here too, so no tool or profile key acts behind the window.
      else if (!/^[a-z]$/.test(k)) handled = false;
      if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const name = entry.meta.name || "Indicator";
  return (
    <div
      className="props ind-style"
      role="dialog"
      aria-label={`${name} line colours`}
      style={{ left: at.x, top: at.top, bottom: at.bottom, maxHeight: `calc(100% - ${(at.top ?? at.bottom ?? 0) + 8}px)` }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="props-header">
        <h2>{name}</h2>
        <button className="close" aria-label="Done" onClick={onClose}>
          ×
        </button>
      </div>
      {plots.map((p, i) => {
        const s = styles[p.id] ?? {};
        const on = p === current;
        return (
          <div key={p.id} className={`ind-style-line${on ? " on" : ""}`} onPointerDown={() => setPick(i)}>
            <div className="ind-style-title">
              <i style={{ background: p.color }} />
              {p.title}
              {plots.length > 1 && on && <span className="ind-style-hint">↑↓ other line</span>}
            </div>
            <div className="props-row">
              <span className="props-label">Colour</span>
              <div className="swatches">
                {DRAWING_COLORS.map((c, n) => {
                  // No colour picked yet: the swatch matching the script's own colour is the one in use.
                  const chosen = s.color ? s.color === c : p.color.toLowerCase() === palette[c].toLowerCase();
                  return (
                    <button
                      key={c}
                      className={`swatch ${chosen ? "on" : ""}`}
                      aria-label={`${c} colour for ${p.title}${on ? `, key ${n + 1}` : ""}`}
                      aria-pressed={chosen}
                      onClick={() => onChange(p.id, { color: c })}
                    >
                      <i style={{ background: palette[c] }} />
                      {on && <span>{n + 1}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
            {p.kind === "line" && (
              <div className="props-row">
                <span className="props-label">{on ? <Kbd>W</Kbd> : null} Width</span>
                <div className="seg">
                  {LINE_WIDTHS.map((w) => (
                    <button
                      key={w}
                      className={plotWidth(s) === w ? "on" : ""}
                      aria-label={`Width ${w}`}
                      aria-pressed={plotWidth(s) === w}
                      onClick={() => onChange(p.id, { width: w })}
                    >
                      <i style={{ height: w }} />
                    </button>
                  ))}
                </div>
              </div>
            )}
            {p.kind === "line" && (
              <div className="props-row">
                <span className="props-label">{on ? <Kbd>D</Kbd> : null} Line</span>
                <div className="seg">
                  {[false, true].map((dashed) => (
                    <button
                      key={String(dashed)}
                      className={Boolean(s.dashed) === dashed ? "on" : ""}
                      aria-pressed={Boolean(s.dashed) === dashed}
                      onClick={() => onChange(p.id, { dashed })}
                    >
                      {dashed ? "Dashed" : "Solid"}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        );
      })}
      <div className="props-footer">
        {onCode && (
          <button className="chip" onClick={onCode} title="Its settings and code, in the script editor">
            Settings and code
          </button>
        )}
        <button className="chip accent" onClick={onClose}>
          <Kbd>O</Kbd> Done
        </button>
      </div>
    </div>
  );
}
