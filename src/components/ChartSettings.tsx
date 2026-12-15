// Settings (the gear in the top bar): candle, line, background and grid
// colours, dark or light mode, and a way to the position size settings.
// Every change shows on the chart at once and is saved with the settings;
// "Theme colour" puts a colour back to the theme's, so it follows dark/light again.

import { DEFAULT_LOOK, type ChartLook } from "../settings";
import { chartColors, type Theme } from "../theme";

interface Props {
  look: ChartLook;
  theme: Theme;
  onLook: (look: ChartLook) => void;
  onTheme: (theme: Theme) => void;
  onPositionSize: () => void;
  onClose: () => void;
}

type ColorKey = "up" | "down" | "line" | "background";

const ROWS: { key: ColorKey; label: string; presets: string[] }[] = [
  { key: "up", label: "Rising candles", presets: ["#2ec76a", "#26a69a", "#17734a", "#4aa8e8", "#f3f2f6"] },
  { key: "down", label: "Falling candles", presets: ["#f87171", "#ef5350", "#b8321c", "#e6a700", "#66666b"] },
  { key: "line", label: "Line and area", presets: ["#4aa8e8", "#2ec76a", "#e6a700", "#a78bfa", "#f3f2f6"] },
  { key: "background", label: "Background", presets: ["#0d0d0d", "#131722", "#000000", "#f3f2ee", "#ffffff"] },
];

export function ChartSettings({ look, theme, onLook, onTheme, onPositionSize, onClose }: Props) {
  const shown = chartColors(theme, look);
  const set = (patch: Partial<ChartLook>) => onLook({ ...look, ...patch });
  const changed = JSON.stringify(look) !== JSON.stringify(DEFAULT_LOOK);

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="dialog chart-settings" role="dialog" aria-labelledby="settings-title" onMouseDown={(e) => e.stopPropagation()}>
        <div className="dialog-header">
          <h2 id="settings-title">Settings</h2>
          <button type="button" className="close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="dialog-body">
          <h3 className="settings-section">Chart colours</h3>
          {ROWS.map(({ key, label, presets }) => {
            const own = look[key];
            const id = `look-${key}`;
            return (
              <div key={key} className="settings-row" role="group" aria-label={label}>
                <label htmlFor={id}>{label}</label>
                <div className="swatches">
                  {presets.map((c) => (
                    <button
                      key={c}
                      type="button"
                      className={`swatch ${own === c ? "on" : ""}`}
                      aria-label={`${label}: ${c}`}
                      aria-pressed={own === c}
                      onClick={() => set({ [key]: c })}
                    >
                      <i style={{ background: c }} />
                    </button>
                  ))}
                  <span className={`swatch custom ${own && !presets.includes(own) ? "on" : ""}`} title="Any colour">
                    <input id={id} type="color" aria-label={`${label}: any colour`} value={shown[key]} onChange={(e) => set({ [key]: e.target.value })} />
                  </span>
                </div>
                <button type="button" className="chip settings-reset" disabled={own === null} onClick={() => set({ [key]: null })}>
                  Theme colour
                </button>
              </div>
            );
          })}
          <div className="settings-row">
            <span>Grid lines</span>
            <div className="seg">
              {[true, false].map((grid) => (
                <button key={String(grid)} type="button" className={look.grid === grid ? "on" : ""} aria-pressed={look.grid === grid} onClick={() => set({ grid })}>
                  {grid ? "Show" : "Hide"}
                </button>
              ))}
            </div>
          </div>

          <h3 className="settings-section">Appearance</h3>
          <div className="settings-row">
            <span>Mode</span>
            <div className="seg">
              {(["dark", "light"] as const).map((t) => (
                <button key={t} type="button" className={theme === t ? "on" : ""} aria-pressed={theme === t} onClick={() => onTheme(t)}>
                  {t === "dark" ? "Dark" : "Light"}
                </button>
              ))}
            </div>
          </div>

          <h3 className="settings-section">Trading</h3>
          <div className="settings-row">
            <span>Account size and risk per trade</span>
            <button type="button" className="chip" onClick={onPositionSize}>
              Position size…
            </button>
          </div>

          <div className="dialog-actions">
            <button type="button" className="chip" disabled={!changed} onClick={() => onLook(DEFAULT_LOOK)}>
              Reset colours
            </button>
            <button type="button" className="chip accent" autoFocus onClick={onClose}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
