// The indicator legend, TradingView-style: top-left of the pane each
// indicator lives in, one row per indicator: name + settings, then the
// value(s) under the mouse (the newest candle when the mouse is off the
// chart). Hover or Tab to a row for its buttons: show/hide, settings, code,
// move to another pane, remove. Drag the name to move it: onto the candles,
// onto another indicator's pane, or onto the "New pane" strip at the bottom.
//
// It sits outside the chart element (like the drawing properties window), so
// its clicks never reach the drawing tools.

import { useEffect, useLayoutEffect, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { IChartApi, MouseEventParams, Time } from "lightweight-charts";
import type { InputValue } from "../indicators/contract";
import type { IndicatorLayer, LegendEntry } from "./IndicatorLayer";
import { formatValue, legendTitle, valueAt, valueIndex } from "./legendValues";
import type { MoveTarget } from "./placement";
import "./legend.css";

export interface LegendActions {
  onToggle?: (key: string) => void;
  onSettings?: (key: string) => void;
  onCode?: (key: string) => void;
  onRemove?: (key: string) => void;
  onMove?: (key: string, target: MoveTarget) => void;
}

interface Props extends LegendActions {
  chart: IChartApi;
  layer: IndicatorLayer;
  /** Saved settings per indicator (the row title shows them). */
  inputs: ReadonlyMap<string, Record<string, InputValue>>;
}

/** A pane's place inside the legend box, in px. */
interface PaneBox {
  top: number;
  bottom: number;
  visible: boolean;
}

/** Height of the "New pane" strip at the bottom while dragging (over the time axis and the last pane's foot). */
const NEW_PANE_STRIP = 28;
/** The pointer must move this far before a press on a name becomes a drag. */
const DRAG_PX = 4;

const icon = (d: string) => (
  <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
    <path d={d} />
  </svg>
);
const ICONS = {
  eye: icon("M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8zM8 10a2 2 0 100-4 2 2 0 000 4z"),
  eyeOff: icon("M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8s-2.4 4.5-6.5 4.5S1.5 8 1.5 8zM2.5 13.5l11-11"),
  gear: icon("M8 10.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"),
  code: icon("M5.5 2.5c-1.5 0-2 .7-2 2v1.5c0 1-.6 2-1.5 2 .9 0 1.5 1 1.5 2v1.5c0 1.3.5 2 2 2M10.5 2.5c1.5 0 2 .7 2 2v1.5c0 1 .6 2 1.5 2-.9 0-1.5 1-1.5 2v1.5c0 1.3-.5 2-2 2"),
  move: icon("M8 1.5v13M5 4.5l3-3 3 3M5 11.5l3 3 3-3"),
  remove: icon("M3.5 3.5l9 9M12.5 3.5l-9 9"),
};

type Drag = { key: string; x: number; y: number; pointerId: number; active: boolean; at: MoveTarget | null };

export function Legend({ chart, layer, inputs, onToggle, onSettings, onCode, onRemove, onMove }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  /** The candle under the mouse, or null (off the chart: the newest). */
  const [time, setTime] = useState<number | null>(null);
  const [panes, setPanes] = useState<PaneBox[]>([]);
  const [menu, setMenu] = useState<string | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;

  // Redraw when the indicators change (a result, a live tick, a move), at most once a frame.
  useEffect(() => {
    let frame = 0;
    const off = layer.subscribe(() => {
      if (!frame) frame = requestAnimationFrame(() => ((frame = 0), redraw()));
    });
    return () => {
      off();
      cancelAnimationFrame(frame);
    };
  }, [layer]);

  useEffect(() => {
    const onCrosshair = (p: MouseEventParams<Time>) => setTime(typeof p.time === "number" ? p.time : null);
    chart.subscribeCrosshairMove(onCrosshair);
    return () => chart.unsubscribeCrosshairMove(onCrosshair);
  }, [chart]);

  // Where each pane is: after every render (cheap), and whenever a pane is resized (window, separator drag).
  const measure = () => {
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    const next = chart.panes().map((p) => {
      const r = p.getHTMLElement()?.getBoundingClientRect();
      return { top: (r?.top ?? 0) - box.top, bottom: (r?.bottom ?? 0) - box.top, visible: p.visible() };
    });
    setPanes((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
  };
  useLayoutEffect(measure);
  useEffect(() => {
    const ro = new ResizeObserver(() => measure());
    for (const p of chart.panes()) {
      const el = p.getHTMLElement();
      if (el) ro.observe(el);
    }
    if (root.current) ro.observe(root.current);
    return () => ro.disconnect();
  });

  // A menu closes on a click elsewhere or Escape.
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.(".legend-menu, .legend-move")) setMenu(null);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [menu]);

  // Escape cancels a drag.
  useEffect(() => {
    if (!drag?.active) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setDrag(null);
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  }, [drag?.active]);

  const entries = layer.legend();
  const groups = layer.groups();
  if (entries.length === 0) return <div ref={root} className="legend" />;

  /** What lies under the pointer while dragging. */
  const targetAt = (clientY: number): MoveTarget | null => {
    const box = root.current?.getBoundingClientRect();
    if (!box) return null;
    const y = clientY - box.top;
    const shown = panes.map((p, i) => ({ ...p, i })).filter((p) => p.visible && p.bottom > p.top);
    const last = shown[shown.length - 1];
    if (!last) return null;
    if (y >= last.bottom - NEW_PANE_STRIP) return { to: "new" };
    const hit = shown.find((p) => y >= p.top && y < p.bottom) ?? (y < shown[0].top ? shown[0] : null);
    if (!hit) return null;
    return hit.i === 0 ? { to: "price" } : { to: "pane", pane: groups[hit.i - 1] };
  };

  const onNameDown = (key: string) => (e: ReactPointerEvent<HTMLElement>) => {
    if (!onMove || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ key, x: e.clientX, y: e.clientY, pointerId: e.pointerId, active: false, at: null });
  };
  const onNameMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const active = d.active || Math.hypot(e.clientX - d.x, e.clientY - d.y) > DRAG_PX;
    const at = active ? targetAt(e.clientY) : null;
    if (active !== d.active || JSON.stringify(at) !== JSON.stringify(d.at)) setDrag({ ...d, active, at });
  };
  const onNameUp = (e: ReactPointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    setDrag(null);
    if (d.active && d.at) onMove?.(d.key, d.at);
  };

  const titleOf = (e: LegendEntry) => legendTitle(e.meta.name, e.meta.inputs, inputs.get(e.key) ?? {});
  const paneLabel = (i: number) => {
    if (i === 0) return "Price chart";
    const names = entries.filter((e) => e.group === groups[i - 1]).map((e) => e.meta.name || "Indicator");
    return `Pane ${i} · ${names.join(", ")}`;
  };

  const row = (e: LegendEntry) => {
    const idx = valueIndex(e.times, time);
    const title = titleOf(e);
    const button = (label: string, svg: ReactNode, onClick: () => void, cls = "") => (
      <button type="button" className={`legend-btn ${cls}`} aria-label={`${label}: ${title}`} title={label} onClick={onClick}>
        {svg}
      </button>
    );
    const current = e.group === "price" ? 0 : groups.indexOf(e.group) + 1;
    return (
      <div
        key={e.key}
        className={["legend-row", !e.visible && "is-hidden", drag?.active && drag.key === e.key && "is-dragging", menu === e.key && "has-menu"]
          .filter(Boolean)
          .join(" ")}
      >
        <span
          className={`legend-name${onMove ? " can-drag" : ""}`}
          title={onMove ? "Drag to another pane" : undefined}
          onPointerDown={onNameDown(e.key)}
          onPointerMove={onNameMove}
          onPointerUp={onNameUp}
          onPointerCancel={() => setDrag(null)}
        >
          {title}
        </span>
        <span className="legend-values">
          {e.plots.map((p, i) => (
            <span key={i} style={{ color: p.color }} title={p.title}>
              {formatValue(valueAt(p.values, idx), p.precision)}
            </span>
          ))}
        </span>
        <span className="legend-actions">
          {onToggle && button(e.visible ? "Hide" : "Show", e.visible ? ICONS.eye : ICONS.eyeOff, () => onToggle(e.key))}
          {onSettings && button("Settings", ICONS.gear, () => onSettings(e.key))}
          {onCode && button("Code", ICONS.code, () => onCode(e.key))}
          {onMove && button("Move to", ICONS.move, () => setMenu(menu === e.key ? null : e.key), "legend-move")}
          {onRemove && button("Remove", ICONS.remove, () => onRemove(e.key))}
        </span>
        {menu === e.key && onMove && (
          <div className="legend-menu" role="menu" aria-label={`Move ${title} to`}>
            {[0, ...groups.map((_, i) => i + 1)].map((i) => (
              <button
                key={i}
                type="button"
                role="menuitem"
                disabled={i === current}
                autoFocus={i === (current === 0 ? 1 : 0)}
                onClick={() => {
                  setMenu(null);
                  onMove(e.key, i === 0 ? { to: "price" } : { to: "pane", pane: groups[i - 1] });
                }}
              >
                {paneLabel(i)}
                {i === current ? " (here)" : ""}
              </button>
            ))}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                onMove(e.key, { to: "new" });
              }}
            >
              New pane below
            </button>
          </div>
        )}
      </div>
    );
  };

  const byPane = new Map<number, LegendEntry[]>();
  for (const e of entries) byPane.set(e.row, [...(byPane.get(e.row) ?? []), e]);
  const at = drag?.active ? drag.at : null;
  const shownPanes = panes.filter((p) => p.visible && p.bottom > p.top);
  const lastBottom = shownPanes.length ? shownPanes[shownPanes.length - 1].bottom : 0;
  const hl =
    at && at.to !== "new" ? panes[at.to === "price" ? 0 : groups.indexOf(at.pane) + 1] : null;

  return (
    <div ref={root} className={`legend${drag?.active ? " is-dragging" : ""}`}>
      {[...byPane].map(([i, list]) => (
        <div key={i} className="legend-pane" style={{ top: (panes[i]?.top ?? 0) + 4 }}>
          {list.map(row)}
        </div>
      ))}
      {drag?.active && (
        <>
          {hl && <div className="legend-drop" style={{ top: hl.top, height: hl.bottom - hl.top }} />}
          <div className={`legend-drop-new${at?.to === "new" ? " is-on" : ""}`} style={{ top: lastBottom - NEW_PANE_STRIP }}>
            New pane
          </div>
        </>
      )}
    </div>
  );
}
