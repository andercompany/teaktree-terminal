import { useEffect, useRef, type ReactNode } from "react";
import { Layout, type Model, type TabNode } from "flexlayout-react";
// flexlayout's structure; layout.css repaints it in the teaktree colours (both themes).
import "flexlayout-react/style/dark.css";
import "./layout.css";
import { keepFloatsOnScreen } from "./actions";
import type { PanelId } from "./model";

// The arrangeable middle of the app: the chart and the panels around it.
// The side toolbar, top bar and status bar stay outside, fixed.

interface Props {
  model: Model;
  /** What each panel shows. Rendered only while the panel is visible. */
  panels: Record<PanelId, ReactNode>;
  /** Any change the user made (drag, dock, resize, collapse, float): save it. */
  onChange: (model: Model) => void;
}

export function Workspace({ model, panels, onChange }: Props) {
  const host = useRef<HTMLDivElement>(null);

  // A floating panel never ends up off screen, also when the window shrinks.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ro = new ResizeObserver(() => keepFloatsOnScreen(model, { width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [model]);

  const factory = (node: TabNode) => {
    const id = node.getComponent() as PanelId;
    return <div className={`tt-panel tt-panel-${id}`}>{panels[id] ?? null}</div>;
  };

  return (
    <div ref={host} className="tt-layout">
      <Layout model={model} factory={factory} onModelChange={onChange} constrainFloatPanels supportsPopout={false} />
    </div>
  );
}
